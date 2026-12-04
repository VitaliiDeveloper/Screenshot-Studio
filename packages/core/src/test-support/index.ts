// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const roots: string[] = [];

/** Creates a fresh directory under the OS temp folder that {@link removeTempRoots} deletes. */
export async function makeTempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

/**
 * Deletes every directory made by {@link makeTempRoot}; pass it to `afterEach`. Windows can briefly
 * hold fresh temp files open (indexing, antivirus), so removal retries instead of failing.
 */
export async function removeTempRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}
