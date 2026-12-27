// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Timeout for test scenarios that chain locked, fsync'd writes. Each runs well under a second idle,
 * but takes several seconds on Windows while the full suite saturates disk and CPU.
 */
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

const roots: string[] = [];

/**
 * Creates a fresh directory under the OS temp folder that {@link removeTempRoots} deletes, and returns
 * its canonical path: macOS reaches the temp folder through the /var symlink and Windows CI through an
 * 8.3 short name, while the code under test reports resolved paths.
 */
export async function makeTempRoot(prefix: string): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  roots.push(root);
  return root;
}

/**
 * Deletes every directory this test file made with {@link makeTempRoot}. Pass it to `afterEach`, or
 * to `afterAll` when roots are created in `beforeAll` or at module scope, because an `afterEach`
 * would delete them after the first test. Not safe with concurrent tests in one file. Windows can
 * briefly hold fresh temp files open (indexing, antivirus), so removal retries instead of failing.
 */
export async function removeTempRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}

export { pastVersionProject, TEST_PROJECT_MIGRATIONS } from "./project-migrations.js";
