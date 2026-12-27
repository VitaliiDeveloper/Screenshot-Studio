// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  acquireLockDirectory,
  StorageLockTimeoutError,
  type LockDirectoryOptions,
} from "@screenshot-studio/core/storage";

export { StorageLockTimeoutError };

type StorageLockOptions = Omit<LockDirectoryOptions, "staleAfterMs" | "heartbeatMs"> & {
  timeoutMs: number;
  retryDelayMs: number;
  /** Stale threshold in milliseconds; see `LockDirectoryOptions.staleAfterMs`. */
  stale?: number;
  /** Heartbeat interval in milliseconds; see `LockDirectoryOptions.heartbeatMs`. */
  update?: number;
};

/**
 * Editor-only storage locks (the managed catalog and recent projects; the managed-project lifecycle
 * lock calls `acquireLockDirectory()` directly). Timeouts,
 * retries, heartbeat, stale recovery, and the in-process attempt queue all belong to the core
 * `acquireLockDirectory()` primitive the project mutation lock also uses; this adapter only keeps
 * the option names its callers use.
 */
export function acquireStorageLock(
  lockPath: string,
  { stale, update, ...options }: StorageLockOptions,
): Promise<() => Promise<void>> {
  return acquireLockDirectory(lockPath, {
    ...options,
    ...(stale === undefined ? {} : { staleAfterMs: stale }),
    ...(update === undefined ? {} : { heartbeatMs: update }),
  });
}
