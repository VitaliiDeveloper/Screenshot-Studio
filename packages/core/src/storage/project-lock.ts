// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  acquireLockDirectory,
  resolveLockDirectoryTimings,
  StorageLockTimeoutError,
  type LockDirectoryTimings,
} from "./lock-directory.js";

export type ProjectLockOptions = LockDirectoryTimings;

export interface ProjectMutationLock {
  /** Releases the lease. Repeated or concurrent calls share one cleanup operation. */
  release(): Promise<void>;
}

function lockPathForCanonicalProject(canonicalProjectPath: string): string {
  return join(
    dirname(canonicalProjectPath),
    `.${basename(canonicalProjectPath)}.screenshot-studio.lock`,
  );
}

export function projectMutationLockPath(projectPath: string): string {
  return lockPathForCanonicalProject(realpathSync(resolve(projectPath)));
}

/**
 * Acquires the local filesystem lease used to serialize complete project read-modify-write
 * transactions. Timeouts, retries, heartbeat, and stale recovery come from the shared
 * `acquireLockDirectory()` primitive, so the CLI, the editor, and editor-only storage locks recover
 * crashed owners identically.
 */
export async function acquireProjectMutationLock(
  projectPath: string,
  options: ProjectLockOptions = {},
): Promise<ProjectMutationLock> {
  const absoluteProjectPath = resolve(projectPath);
  const timings = resolveLockDirectoryTimings(options);
  let canonicalProjectPath: string;
  try {
    canonicalProjectPath = realpathSync(absoluteProjectPath);
  } catch (error) {
    throw new Error(`Failed to resolve the project path before locking ${absoluteProjectPath}`, {
      cause: error,
    });
  }
  let releaseFileLock: () => Promise<void>;

  try {
    releaseFileLock = await acquireLockDirectory(
      lockPathForCanonicalProject(canonicalProjectPath),
      timings,
    );
  } catch (error) {
    if (error instanceof StorageLockTimeoutError) {
      throw new Error(
        `Timed out waiting for the project mutation lock for ${absoluteProjectPath}; another local process may be editing it`,
        { cause: error },
      );
    }
    throw new Error(`Failed to acquire the project mutation lock for ${absoluteProjectPath}`, {
      cause: error,
    });
  }

  let releasePromise: Promise<void> | undefined;
  return {
    release() {
      releasePromise ??= releaseFileLock().catch((error: unknown) => {
        throw new Error(`Failed to release the project mutation lock for ${absoluteProjectPath}`, {
          cause: error,
        });
      });
      return releasePromise;
    },
  };
}

export async function withProjectMutation<T>(
  projectPath: string,
  operation: () => Promise<T>,
  options: ProjectLockOptions = {},
): Promise<T> {
  const lock = await acquireProjectMutationLock(projectPath, options);
  let operationCompleted = false;
  let operationResult: T | undefined;
  let operationError: unknown;

  try {
    operationResult = await operation();
    operationCompleted = true;
  } catch (error) {
    operationError = error;
  }

  try {
    await lock.release();
  } catch (releaseError) {
    if (!operationCompleted) {
      throw new AggregateError(
        [operationError, releaseError],
        `Project mutation and lock release both failed for ${resolve(projectPath)}`,
        { cause: releaseError },
      );
    }
    throw releaseError;
  }

  if (!operationCompleted) throw operationError;
  return operationResult as T;
}
