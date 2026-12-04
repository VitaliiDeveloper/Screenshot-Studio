// SPDX-License-Identifier: Apache-2.0
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, stat, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireLockDirectory } from "@screenshot-studio/core/storage";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";
import {
  acquireManagedProjectLifecycleLock,
  managedProjectLifecycleLockPath,
} from "./managed-project-lifecycle-lock.server.js";

vi.mock("@screenshot-studio/core/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@screenshot-studio/core/storage")>();
  // Pass-through spy: real leases, but the timings handed to the shared primitive are observable.
  return { ...actual, acquireLockDirectory: vi.fn(actual.acquireLockDirectory) };
});

// A tsx child cold-starts in about 0.6 s on an idle machine and several times slower on a loaded
// one, so the 5 s default leaves too little headroom for tests that wait on a real child process.
const CHILD_PROCESS_TIMEOUT_MS = 30_000;
const roots: string[] = [];
const children = new Set<ChildProcess>();
const WEB_TSCONFIG = fileURLToPath(new URL("../../tsconfig.json", import.meta.url));
const PROJECT_ID = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const SECOND_PROJECT_ID = "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function shortOptions() {
  return { timeoutMs: 0, staleAfterMs: 5_000, retryDelayMs: 10, heartbeatMs: 1_000 };
}

function waitForOutput(child: ChildProcess, expected: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    child.stdout?.on("data", (chunk) => {
      output += String(chunk);
      if (output.includes(expected)) resolve();
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (!output.includes(expected)) reject(new Error(`child exited ${code}: ${output}`));
    });
  });
}

afterEach(async () => {
  vi.mocked(acquireLockDirectory).mockClear();
  for (const child of children) child.kill("SIGKILL");
  children.clear();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

describe("managed project lifecycle lock", () => {
  it("rejects traversal ids and serializes one project lifecycle", async () => {
    const root = await mkdtemp(join(tmpdir(), "managed-lifecycle-lock-"));
    roots.push(root);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
    await mkdir(config.lifecycleLocksRoot, { recursive: true });

    await expect(acquireManagedProjectLifecycleLock(config, "../escape", shortOptions()))
      .rejects.toThrow(/project id/i);
    const first = await acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions());
    await expect(acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions()))
      .rejects.toThrow(/lifecycle lock/i);
    await first.release();
    await expect(stat(managedProjectLifecycleLockPath(config, PROJECT_ID)))
      .rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps lifecycle leases for different projects isolated in one process", async () => {
    const root = await mkdtemp(join(tmpdir(), "managed-lifecycle-isolation-"));
    roots.push(root);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
    await mkdir(config.lifecycleLocksRoot, { recursive: true });

    const first = await acquireManagedProjectLifecycleLock(config, PROJECT_ID);
    const second = await acquireManagedProjectLifecycleLock(config, SECOND_PROJECT_ID);

    await expect(first.release()).resolves.toBeUndefined();
    await expect(second.release()).resolves.toBeUndefined();
    await expect(stat(managedProjectLifecycleLockPath(config, PROJECT_ID)))
      .rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(managedProjectLifecycleLockPath(config, SECOND_PROJECT_ID)))
      .rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a contender owned by another process and recovers its stale lease", async () => {
    const root = await mkdtemp(join(tmpdir(), "managed-lifecycle-child-"));
    roots.push(root);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
    await mkdir(config.lifecycleLocksRoot, { recursive: true });
    const fixture = fileURLToPath(new URL("./fixtures/managed-lifecycle-lock-child.ts", import.meta.url));
    const child = spawn(process.execPath, ["--import", "tsx", fixture, root, PROJECT_ID], {
      env: { ...process.env, TSX_TSCONFIG_PATH: WEB_TSCONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    await waitForOutput(child, "acquired\n");

    await expect(acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions()))
      .rejects.toThrow(/lifecycle lock/i);
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGKILL");
    await exited;
    children.delete(child);
    const stale = new Date(Date.now() - 10_000);
    await utimes(managedProjectLifecycleLockPath(config, PROJECT_ID), stale, stale);

    const recovered = await acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions());
    await recovered.release();
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("rejects a lifecycle-lock root redirected through a static symlink", async () => {
    const root = await mkdtemp(join(tmpdir(), "managed-lifecycle-symlink-"));
    roots.push(root);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
    const outside = join(root, "outside-locks");
    await mkdir(outside);
    await symlink(outside, config.lifecycleLocksRoot);

    await expect(acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions()))
      .rejects.toThrow(/storage boundary/i);
    await expect(stat(join(outside, `${PROJECT_ID}.lock`))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a symlinked configured root before creating lifecycle state in its target", async () => {
    const container = await mkdtemp(join(tmpdir(), "managed-lifecycle-root-symlink-"));
    roots.push(container);
    const outside = join(container, "outside");
    const declared = join(container, "declared");
    await mkdir(outside);
    await symlink(outside, declared);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: declared });

    await expect(acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions()))
      .rejects.toThrow(/storage root/i);
    await expect(readdir(outside)).resolves.toEqual([]);
  });

  it.each([
    [{ timeoutMs: -1 }, /timeoutMs/],
    [{ staleAfterMs: 4_999 }, /staleAfterMs/],
    [{ retryDelayMs: 0 }, /retryDelayMs/],
    [{ heartbeatMs: 999 }, /heartbeatMs/],
    [{ staleAfterMs: 6_000, heartbeatMs: 3_001 }, /heartbeatMs .*staleAfterMs \/ 2/],
    [{ timeoutMs: Number.NaN }, /timeoutMs/],
  ])("rejects unsafe timings %o with a RangeError before touching the filesystem", async (options, message) => {
    const container = await mkdtemp(join(tmpdir(), "managed-lifecycle-timings-"));
    roots.push(container);
    // A configured root that does not exist yet: acquisition would create it and lifecycle-locks/.
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: join(container, "data") });

    const rejection = acquireManagedProjectLifecycleLock(config, PROJECT_ID, options);
    await expect(rejection).rejects.toBeInstanceOf(RangeError);
    await expect(rejection).rejects.toThrow(message);
    await expect(readdir(container)).resolves.toEqual([]);
    expect(acquireLockDirectory).not.toHaveBeenCalled();
  });

  it("applies the shared lease defaults when no timings are given", async () => {
    const root = await mkdtemp(join(tmpdir(), "managed-lifecycle-defaults-"));
    roots.push(root);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });

    const lease = await acquireManagedProjectLifecycleLock(config, PROJECT_ID);
    expect(acquireLockDirectory).toHaveBeenCalledTimes(1);
    expect(acquireLockDirectory).toHaveBeenCalledWith(managedProjectLifecycleLockPath(config, PROJECT_ID), {
      timeoutMs: 30_000,
      staleAfterMs: 30_000,
      retryDelayMs: 50,
      heartbeatMs: 10_000,
    });
    // The default 30 s budget would wait; a zero budget proves the lease is held and contended.
    await expect(acquireManagedProjectLifecycleLock(config, PROJECT_ID, shortOptions()))
      .rejects.toThrow(/Timed out waiting for managed project lifecycle lock/);
    await lease.release();
    await expect(stat(managedProjectLifecycleLockPath(config, PROJECT_ID))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
