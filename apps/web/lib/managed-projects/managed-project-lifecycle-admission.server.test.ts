// SPDX-License-Identifier: Apache-2.0
import { spawn, type ChildProcess } from "node:child_process";
import { link, lstat, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { acquireProjectMutationLock } from "@screenshot-studio/core/storage";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { acquireManagedProjectLifecycleLock } from "./managed-project-lifecycle-lock.server.js";
import { ManagedProjectLifecycleService } from "./managed-project-lifecycle.server.js";
import {
  DURABLE_SCENARIO_TIMEOUT_MS,
  fixture,
  OPERATION_ID,
  request,
} from "./managed-project-lifecycle-test-fixtures.js";
import { withManagedProjectReadGuard } from "./managed-project-mutation-guard.server.js";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

// A tsx child cold-starts in about 0.6 s on an idle machine and several times slower on a loaded
// one, so the 5 s default leaves too little headroom for tests that wait on a real child process.
const CHILD_PROCESS_TIMEOUT_MS = 30_000;
const childProcesses = new Set<ChildProcess>();
const managedPutChild = fileURLToPath(new URL("./fixtures/managed-put-child.ts", import.meta.url));
const WEB_TSCONFIG = fileURLToPath(new URL("../../tsconfig.json", import.meta.url));

afterEach(async () => {
  for (const child of childProcesses) child.kill("SIGKILL");
  childProcesses.clear();
  await removeTempRoots();
});

function waitForChildOutput(child: ChildProcess, expected: string, timeoutMs = CHILD_PROCESS_TIMEOUT_MS / 2): Promise<void> {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${expected}: ${stderr}`)); }, timeoutMs);
    const onStdout = (chunk: Buffer | string) => {
      stdout += chunk.toString();
      if (stdout.includes(expected)) { cleanup(); resolve(); }
    };
    const onStderr = (chunk: Buffer | string) => { stderr += chunk.toString(); };
    const onExit = (code: number | null) => {
      cleanup();
      if (!stdout.includes(expected)) reject(new Error(`child exited ${code}: ${stderr}`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout?.off("data", onStdout);
      child.stderr?.off("data", onStderr);
      child.off("exit", onExit);
    };
    child.stdout?.on("data", onStdout);
    child.stderr?.on("data", onStderr);
    child.once("exit", onExit);
  });
}

describe("ManagedProjectLifecycleService deletion admission", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("permanently deletes a managed project through an internal tombstone and invalidates its session", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry);

    await expect(lifecycle.permanentlyDelete(request(input))).resolves.toMatchObject({
      operationId: OPERATION_ID,
      projectId: input.project.id,
      state: "complete",
    });

    await expect(lstat(input.project.projectDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual([]);
    await expect(new ManagedProjectCatalogStore(input.config).getActive(input.project.id))
      .resolves.toBeUndefined();
    expect(input.registry.peek(input.session.descriptor.sessionId)).toBeUndefined();
    await expect(lstat(join(input.config.root, "trash"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects stale lifecycle and Project revisions before durable admission", async () => {
    for (const overrides of [
      { expectedLifecycleRevision: 2 },
      { expectedProjectRevision: "f".repeat(64) },
    ]) {
      const input = await fixture();
      const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry);

      await expect(lifecycle.permanentlyDelete({ ...request(input), ...overrides }))
        .rejects.toThrow(/revision/i);
      await expect(readFile(input.project.projectPath, "utf8")).resolves.toContain("Managed");
      await expect(new ManagedProjectCatalogStore(input.config).read())
        .resolves.toMatchObject({ entries: [{ id: input.project.id }], deletions: [] });
    }
  });

  it("rejects an existing recovery intent before durable deletion admission", async () => {
    const input = await fixture();
    const intentPath = join(input.config.recoveryRoot, `${input.project.id}.json`);
    const existing = `${JSON.stringify({ version: 1, operation: "publish", id: input.project.id })}\n`;
    await writeFile(intentPath, existing);

    await expect(new ManagedProjectLifecycleService(input.config, input.registry)
      .permanentlyDelete(request(input))).rejects.toThrow(/recovery|intent/i);

    await expect(readFile(intentPath, "utf8")).resolves.toBe(existing);
    await expect(new ManagedProjectCatalogStore(input.config).read())
      .resolves.toMatchObject({ entries: [{ id: input.project.id }], deletions: [] });
  });

  it("drains the project mutation lease before deletion admission", async () => {
    const input = await fixture();
    const projectLock = await acquireProjectMutationLock(input.project.projectPath, {
      timeoutMs: 0, staleAfterMs: 5_000, retryDelayMs: 10, heartbeatMs: 1_000,
    });
    let settled = false;
    const deleting = new ManagedProjectLifecycleService(input.config, input.registry)
      .permanentlyDelete(request(input)).finally(() => { settled = true; });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(settled).toBe(false);
    await projectLock.release();

    await expect(deleting).resolves.toMatchObject({ state: "complete" });
  });

  it("rejects a real child-process write after durable deletion admission", async () => {
    const input = await fixture();
    let reachedReservation!: () => void;
    const reservationReached = new Promise<void>((resolve) => { reachedReservation = resolve; });
    let continueDeletion!: () => void;
    const deletionCanContinue = new Promise<void>((resolve) => { continueDeletion = resolve; });
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: async (point) => {
        if (point !== "after-reservation") return;
        reachedReservation();
        await deletionCanContinue;
      },
    });
    const deleting = lifecycle.permanentlyDelete(request(input));
    await reservationReached;
    const child = spawn(process.execPath, [
      "--import", "tsx", managedPutChild, input.config.root, input.project.id, input.projectRevision,
    ], {
      cwd: join(dirname(managedPutChild), "..", "..", ".."),
      env: { ...process.env, TSX_TSCONFIG_PATH: WEB_TSCONFIG },
      stdio: ["ignore", "pipe", "pipe"],
    });
    childProcesses.add(child);
    continueDeletion();
    await waitForChildOutput(child, "status:409\n");
    childProcesses.delete(child);
    await expect(deleting).resolves.toMatchObject({ state: "complete" });
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("fails before reservation for unsafe project trees and redirected managed roots", async () => {
    const linked = await fixture();
    await symlink(join(linked.config.root, "outside"), join(linked.project.projectDirectory, "escape"));
    await expect(new ManagedProjectLifecycleService(linked.config, linked.registry)
      .permanentlyDelete(request(linked))).rejects.toThrow(/symbolic link/i);
    await expect(new ManagedProjectCatalogStore(linked.config).read())
      .resolves.toMatchObject({ deletions: [] });

    const hardLinked = await fixture();
    await link(hardLinked.project.projectPath, join(hardLinked.project.projectDirectory, "copy.json"));
    await expect(new ManagedProjectLifecycleService(hardLinked.config, hardLinked.registry)
      .permanentlyDelete(request(hardLinked))).rejects.toThrow(/hard link/i);
    await expect(new ManagedProjectCatalogStore(hardLinked.config).read())
      .resolves.toMatchObject({ deletions: [] });

    const redirected = await fixture();
    const outside = join(redirected.config.root, "outside-tombstones");
    await mkdir(outside);
    await rm(redirected.config.tombstonesRoot, { recursive: true });
    await symlink(outside, redirected.config.tombstonesRoot);
    await expect(new ManagedProjectLifecycleService(redirected.config, redirected.registry)
      .permanentlyDelete(request(redirected))).rejects.toThrow(/storage boundary/i);
    await expect(readdir(outside)).resolves.toEqual([]);
  });

  it("holds managed reads ahead of deletion admission and rejects reads that start after admission", async () => {
    const input = await fixture();
    let releaseRead!: () => void;
    const readCanFinish = new Promise<void>((resolve) => { releaseRead = resolve; });
    let readStarted!: () => void;
    const readDidStart = new Promise<void>((resolve) => { readStarted = resolve; });
    const reading = withManagedProjectReadGuard(input.session, async (lifecycleLock) => {
      readStarted();
      await readCanFinish;
      await input.repository.open(input.project.id, lifecycleLock);
      return readFile(input.project.projectPath, "utf8");
    }, { config: input.config });
    await readDidStart;

    let reservationReached = false;
    const deleting = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => { if (point === "after-reservation") reservationReached = true; },
    }).permanentlyDelete(request(input));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reservationReached).toBe(false);

    releaseRead();
    await expect(reading).resolves.toContain("Managed");
    await expect(deleting).resolves.toMatchObject({ state: "complete" });
    await expect(withManagedProjectReadGuard(input.session, async () => "read", {
      config: input.config,
    })).rejects.toThrow(/lifecycle changed/i);
  });

  it("rejects a lifecycle proof acquired for the same project id under another storage root", async () => {
    const input = await fixture();
    const foreignRoot = await makeTempRoot("managed-project-foreign-lock-");
    const foreignConfig = resolveManagedProjectStorageConfig({
      SCREENSHOT_STUDIO_DATA_ROOT: foreignRoot,
    });
    const foreignLock = await acquireManagedProjectLifecycleLock(foreignConfig, input.project.id);

    await expect(input.repository.open(input.project.id, foreignLock))
      .rejects.toThrow(/matching managed project lifecycle lock/i);
    await foreignLock.release();
    await expect(readFile(input.project.projectPath, "utf8")).resolves.toContain("Managed");
  });

  it("rejects a lifecycle proof acquired from another lock namespace in the same storage root", async () => {
    const input = await fixture();
    const alternateConfig = {
      ...input.config,
      lifecycleLocksRoot: join(input.config.root, "alternate-lifecycle-locks"),
    };
    const alternateLock = await acquireManagedProjectLifecycleLock(alternateConfig, input.project.id);

    await expect(input.repository.open(input.project.id, alternateLock))
      .rejects.toThrow(/matching managed project lifecycle lock/i);
    await alternateLock.release();
    await expect(readFile(input.project.projectPath, "utf8")).resolves.toContain("Managed");
  });
});
