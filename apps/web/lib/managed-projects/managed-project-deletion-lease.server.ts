// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import {
  acquireManagedProjectLifecycleLock,
  assertManagedProjectLifecycleLockHeld,
  type ManagedProjectLifecycleLock,
} from "./managed-project-lifecycle-lock.server.js";

/**
 * Runs `operation`, then always runs `release`. When both fail, the two errors surface together
 * under `message`; a release failure after a successful operation is rethrown on its own.
 */
export async function runThenRelease<T>(
  operation: () => Promise<T>,
  release: () => Promise<void>,
  message: string,
): Promise<T> {
  let result: T | undefined;
  let operationError: unknown;
  try { result = await operation(); } catch (error) { operationError = error; }
  try { await release(); } catch (releaseError) {
    if (operationError) {
      throw new AggregateError([operationError, releaseError], message, { cause: releaseError });
    }
    throw releaseError;
  }
  if (operationError) throw operationError;
  return result as T;
}

/**
 * Runs a deletion step under the project's lifecycle lease: the caller's lease when it supplies one
 * (which must be the matching proof), otherwise a lease acquired and released around the step.
 */
export async function withDeletionLease<T>(
  config: ManagedProjectStorageConfig,
  projectId: string,
  lifecycleLock: ManagedProjectLifecycleLock | undefined,
  operation: (lease: ManagedProjectLifecycleLock) => Promise<T>,
): Promise<T> {
  if (lifecycleLock) {
    assertManagedProjectLifecycleLockHeld(lifecycleLock, config, projectId);
    return operation(lifecycleLock);
  }
  const lease = await acquireManagedProjectLifecycleLock(config, projectId);
  return runThenRelease(() => operation(lease), () => lease.release(), "Deletion and lock release failed");
}
