// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type * as nodeFs from "node:fs";
import { realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { lock as lockFile, type LockOptions } from "proper-lockfile";
import { errorCode } from "./errors.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_STALE_AFTER_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 50;
const DEFAULT_HEARTBEAT_MS = 10_000;
const MINIMUM_STALE_AFTER_MS = 5_000;
const MINIMUM_HEARTBEAT_MS = 1_000;

export interface LockDirectoryTimings {
  /** Maximum time spent waiting for another local owner. Zero makes one immediate attempt. */
  timeoutMs?: number;
  /** Age after which an unrefreshed lock may be recovered following a process crash. */
  staleAfterMs?: number;
  /** Constant delay between acquisition attempts. */
  retryDelayMs?: number;
  /** Interval used to refresh the active lock lease. */
  heartbeatMs?: number;
}

export interface LockDirectoryOptions extends LockDirectoryTimings {
  /** Called when the heartbeat loses the lease. The default throws, which is fail-fast. */
  onCompromised?: (error: Error) => void;
  /** Test seam for the directory operations behind the lease (mkdir, stat, rmdir, utimes). */
  fs?: typeof nodeFs;
}

export type ResolvedLockDirectoryTimings = Required<LockDirectoryTimings>;

export class StorageLockTimeoutError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StorageLockTimeoutError";
  }
}

function checkedDuration(value: number, name: keyof LockDirectoryTimings, minimum: number): number {
  if (!Number.isFinite(value) || value < minimum) {
    throw new RangeError(`${name} must be a finite number greater than or equal to ${minimum}`);
  }
  return value;
}

/** Applies the shared lease defaults and rejects unsafe timings before any filesystem access. */
export function resolveLockDirectoryTimings(
  options: LockDirectoryTimings = {},
): ResolvedLockDirectoryTimings {
  const timeoutMs = checkedDuration(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, "timeoutMs", 0);
  const staleAfterMs = checkedDuration(
    options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS,
    "staleAfterMs",
    MINIMUM_STALE_AFTER_MS,
  );
  const retryDelayMs = checkedDuration(
    options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
    "retryDelayMs",
    1,
  );
  const defaultHeartbeatMs = Math.min(DEFAULT_HEARTBEAT_MS, Math.floor(staleAfterMs / 2));
  const heartbeatMs = checkedDuration(
    options.heartbeatMs ?? defaultHeartbeatMs,
    "heartbeatMs",
    MINIMUM_HEARTBEAT_MS,
  );
  if (heartbeatMs > staleAfterMs / 2) {
    throw new RangeError("heartbeatMs must be less than or equal to staleAfterMs / 2");
  }
  return { timeoutMs, staleAfterMs, retryDelayMs, heartbeatMs };
}

// One process may hold several bundled copies of this module (the Next.js server does), so the
// queues live on a process-wide registry rather than in module state.
const ATTEMPT_QUEUES_GLOBAL_KEY = Symbol.for("screenshot-studio.storage-lock-attempts");

function attemptQueues(): Map<string, Promise<void>> {
  const processGlobal = globalThis as typeof globalThis & { [key: symbol]: unknown };
  processGlobal[ATTEMPT_QUEUES_GLOBAL_KEY] ??= new Map<string, Promise<void>>();
  return processGlobal[ATTEMPT_QUEUES_GLOBAL_KEY] as Map<string, Promise<void>>;
}

/**
 * Breaking a stale lock is stat, rmdir, mkdir, so two overlapping attempts in one process could
 * each see the stale lock and one could delete the other's fresh lock. Only single attempts queue:
 * the retry delay and the owner's critical section stay outside.
 */
function inAttemptQueue<T>(lockPath: string, attempt: () => Promise<T>): Promise<T> {
  const queues = attemptQueues();
  const result = (queues.get(lockPath) ?? Promise.resolve()).then(attempt);
  const settled = result.then(() => undefined, () => undefined);
  queues.set(lockPath, settled);
  void settled.then(() => {
    if (queues.get(lockPath) === settled) queues.delete(lockPath);
  });
  return result;
}

function failFast(error: Error): never {
  // Exclusive ownership is a persistence invariant. Continuing after a compromised heartbeat could
  // let two processes write the same resource.
  throw error;
}

/**
 * Acquires the local lock directory at `lockPath` and returns its release function. This is the
 * only `proper-lockfile` wrapper: every Screenshot Studio lock shares its timeout, retry, heartbeat,
 * stale recovery, and fail-fast compromise handling.
 *
 * The lock's in-process identity is the canonical lock path itself. `proper-lockfile` tracks owned
 * locks by its `file` argument, so sharing one `file` between several lock paths would let them
 * overwrite each other's heartbeat and release state. Exhausting the budget while another owner
 * holds the lease throws `StorageLockTimeoutError`; other errors propagate unchanged.
 */
export async function acquireLockDirectory(
  lockPath: string,
  options: LockDirectoryOptions = {},
): Promise<() => Promise<void>> {
  const { timeoutMs, staleAfterMs, retryDelayMs, heartbeatMs } = resolveLockDirectoryTimings(options);
  const canonicalLockPath = join(await realpath(dirname(lockPath)), basename(lockPath));
  const lockOptions: LockOptions = {
    lockfilePath: canonicalLockPath,
    realpath: false,
    retries: 0,
    stale: staleAfterMs,
    update: heartbeatMs,
    onCompromised: options.onCompromised ?? failFast,
    ...(options.fs ? { fs: options.fs } : {}),
  };
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      return await inAttemptQueue(canonicalLockPath, () => lockFile(canonicalLockPath, lockOptions));
    } catch (error) {
      if (Date.now() + retryDelayMs > deadline) {
        throw errorCode(error) === "ELOCKED"
          ? new StorageLockTimeoutError(`Timed out waiting for storage lock ${canonicalLockPath}`, {
            cause: error,
          })
          : error;
      }
      await delay(retryDelayMs);
    }
  }
}
