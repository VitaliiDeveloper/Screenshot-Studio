// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as fs from "node:fs";
import { mkdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  acquireLockDirectory,
  resolveLockDirectoryTimings,
  StorageLockTimeoutError,
  type LockDirectoryOptions,
} from "./lock-directory.js";
import { acquireProjectMutationLock, projectMutationLockPath } from "./project-lock.js";

type Acquire = typeof acquireLockDirectory;

let root: string;
let lockPath: string;

const quiet = { staleAfterMs: 30_000, heartbeatMs: 10_000, retryDelayMs: 5, onCompromised() {} };

beforeEach(async () => {
  root = await makeTempRoot("lock-directory-");
  lockPath = join(root, ".test.lock");
});

afterEach(async () => {
  vi.resetModules();
  await removeTempRoots();
});

async function makeStale(path: string): Promise<void> {
  await mkdir(path);
  const longAgo = new Date(Date.now() - 3_600_000);
  await utimes(path, longAgo, longAgo);
}

/**
 * Replays the stale-break interleaving: a waiter that already saw the lock as stale only removes
 * it once the other waiter holds its fresh lock.
 */
async function raceForStaleLock(first: Acquire, second: Acquire) {
  await makeStale(lockPath);

  let openGate = () => {};
  const gate = new Promise<void>((resolve) => { openGate = resolve; });
  let removals = 0;
  const delayedSecondRemoval = {
    ...fs,
    rmdir(target: fs.PathLike, callback: fs.NoParamCallback) {
      removals += 1;
      if (removals === 1) return fs.rmdir(target, callback);
      void gate.then(() => fs.rmdir(target, callback));
    },
  } as unknown as typeof fs;
  const options: LockDirectoryOptions = { ...quiet, timeoutMs: 0, fs: delayedSecondRemoval };

  const attempts = [first(lockPath, options), second(lockPath, options)];
  for (const attempt of attempts) void attempt.then(openGate, () => {});
  const results = await Promise.allSettled(attempts);
  await Promise.allSettled(results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value()] : []));
  return results;
}

describe("acquireLockDirectory", () => {
  it("creates the lock directory and removes it on release", async () => {
    const release = await acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 0 });

    await expect(stat(lockPath)).resolves.toBeDefined();
    await release();
    await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("recovers a lock directory whose heartbeat stopped past the stale threshold", async () => {
    await makeStale(lockPath);

    const release = await acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 0 });

    await release();
    await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a lock directory that is still within the stale threshold", async () => {
    await mkdir(lockPath);

    await expect(acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 0 }))
      .rejects.toMatchObject({ name: "StorageLockTimeoutError", cause: { code: "ELOCKED" } });
    await expect(stat(lockPath)).resolves.toBeDefined();
  });

  it("lets only one same-process waiter break a stale lock", async () => {
    const results = await raceForStaleLock(acquireLockDirectory, acquireLockDirectory);

    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find(({ status }) => status === "rejected"))
      .toMatchObject({ reason: expect.any(StorageLockTimeoutError) });
  });

  it("serializes attempts between separately bundled copies of this module", async () => {
    vi.resetModules();
    const { acquireLockDirectory: otherBundleCopy } = await import("./lock-directory.js");
    expect(otherBundleCopy).not.toBe(acquireLockDirectory);

    const results = await raceForStaleLock(acquireLockDirectory, otherBundleCopy);

    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("times a waiter out on its own budget while another waiter keeps retrying", async () => {
    const releaseHolder = await acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 0 });
    const patient = acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 30_000 });

    await expect(acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 20 }))
      .rejects.toBeInstanceOf(StorageLockTimeoutError);

    await releaseHolder();
    const releasePatient = await patient;
    await releasePatient();
  });

  it("propagates errors other than a held lock unchanged", async () => {
    await rm(root, { recursive: true, force: true });

    await expect(acquireLockDirectory(lockPath, { ...quiet, timeoutMs: 0 }))
      .rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects unsafe timings before touching the filesystem", async () => {
    await expect(acquireLockDirectory(lockPath, { ...quiet, staleAfterMs: 4_999 }))
      .rejects.toThrow(/staleAfterMs/);
    await expect(stat(lockPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("applies the shared defaults and derives the heartbeat from a lowered stale threshold", () => {
    expect(resolveLockDirectoryTimings()).toEqual({
      timeoutMs: 30_000, staleAfterMs: 30_000, retryDelayMs: 50, heartbeatMs: 10_000,
    });
    expect(resolveLockDirectoryTimings({ staleAfterMs: 6_000 }).heartbeatMs).toBe(3_000);
  });
});

describe("project mutation lock on the shared primitive", () => {
  it("shares the stale-break attempt queue with other locks on the same directory", async () => {
    const projectPath = join(root, "app-store-screenshots.json");
    await writeFile(projectPath, "{}\n", "utf8");
    const projectLockPath = projectMutationLockPath(projectPath);
    await makeStale(projectLockPath);

    // The storage-lock contender holds its stale-lock removal until the project lock owns a fresh
    // lease (or briefly, if it went first). Without one shared queue it would delete that lease.
    let projectLockAcquired = () => {};
    const projectLockOwned = new Promise<void>((resolve) => { projectLockAcquired = resolve; });
    const heldRemoval = {
      ...fs,
      rmdir(target: fs.PathLike, callback: fs.NoParamCallback) {
        void Promise.race([projectLockOwned, new Promise((resolve) => setTimeout(resolve, 50))])
          .then(() => fs.rmdir(target, callback));
      },
    } as unknown as typeof fs;

    const viaProjectLock = acquireProjectMutationLock(projectPath, { timeoutMs: 0, retryDelayMs: 5 })
      .then((lock) => { projectLockAcquired(); return () => lock.release(); });
    const viaStorageLock = acquireLockDirectory(projectLockPath, {
      ...quiet, timeoutMs: 0, fs: heldRemoval,
    });
    const results = await Promise.allSettled([viaProjectLock, viaStorageLock]);
    await Promise.allSettled(results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value()] : []));

    expect(results.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});
