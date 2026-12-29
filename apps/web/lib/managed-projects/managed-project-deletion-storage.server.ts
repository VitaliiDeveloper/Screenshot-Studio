// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, mkdir, realpath, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { errorCode } from "@screenshot-studio/core/storage";
import type { ManagedDirectoryIdentity } from "./managed-project-catalog-document.server.js";
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { tombstoneName } from "./managed-project-deletion-intent.server.js";
import {
  ensureManagedStorageRoot,
  validateManagedStorageChildRoot,
} from "./managed-project-lifecycle-lock.server.js";
import { MANAGED_PROJECT_ID_PATTERN } from "@web/lib/project-ids.js";

export async function pathExists(path: string): Promise<boolean> {
  try { await lstat(path); return true; } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
}

/** Device and inode of a deletion directory: the proof that a moved directory is still the reserved one. */
export async function directoryIdentity(path: string): Promise<ManagedDirectoryIdentity> {
  const info = await stat(path, { bigint: true });
  if (!info.isDirectory()) throw new Error("Managed deletion target must be a directory");
  return { device: info.dev.toString(), inode: info.ino.toString() };
}

/** Creates every storage root deletion touches and proves each is a real child of the managed root. */
export async function ensureManagedDeletionDirectories(config: ManagedProjectStorageConfig): Promise<void> {
  await ensureManagedStorageRoot(config);
  await Promise.all([
    mkdir(config.projectsRoot, { recursive: true, mode: 0o700 }),
    mkdir(config.recoveryRoot, { recursive: true, mode: 0o700 }),
    mkdir(config.tombstonesRoot, { recursive: true, mode: 0o700 }),
    mkdir(config.lifecycleLocksRoot, { recursive: true, mode: 0o700 }),
  ]);
  await Promise.all([
    validateManagedStorageChildRoot(config, config.projectsRoot),
    validateManagedStorageChildRoot(config, config.recoveryRoot),
    validateManagedStorageChildRoot(config, config.tombstonesRoot),
    validateManagedStorageChildRoot(config, config.lifecycleLocksRoot),
  ]);
}

/** Canonical path of the managed project directory `id` under `root`, refusing links and escapes. */
export async function ownedManagedProjectDirectory(
  config: ManagedProjectStorageConfig,
  root: string,
  id: string,
): Promise<string> {
  if (!MANAGED_PROJECT_ID_PATTERN.test(id)) throw new TypeError("Invalid managed project id");
  return ownedChildDirectory(config, root, id, "Managed project is outside its storage boundary");
}

/** Canonical path of a deletion's tombstone directory, refusing links and escapes. */
export async function ownedDeletionTombstone(
  config: ManagedProjectStorageConfig,
  projectId: string,
  operationId: string,
): Promise<string> {
  return ownedChildDirectory(
    config,
    config.tombstonesRoot,
    tombstoneName(projectId, operationId),
    "Managed deletion tombstone is outside its storage boundary",
  );
}

async function ownedChildDirectory(
  config: ManagedProjectStorageConfig,
  root: string,
  name: string,
  boundaryError: string,
): Promise<string> {
  const canonicalRoot = await validateManagedStorageChildRoot(config, root);
  const path = join(root, name);
  const info = await lstat(path);
  const canonical = await realpath(path);
  if (!info.isDirectory() || info.isSymbolicLink() || dirname(canonical) !== canonicalRoot
    || canonical !== join(canonicalRoot, name)) {
    throw new Error(boundaryError);
  }
  return canonical;
}
