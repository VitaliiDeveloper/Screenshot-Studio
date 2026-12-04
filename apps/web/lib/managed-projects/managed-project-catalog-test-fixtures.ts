// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ActiveManagedProjectCatalogEntry } from "./managed-project-catalog-document.server.js";
import {
  resolveManagedProjectStorageConfig,
  type ManagedProjectStorageConfig,
} from "./managed-project-config.server.js";

// Each scenario stages, publishes, and journals managed projects through locked, fsync'd writes:
// about 0.1 s idle, but several seconds on Windows while the full suite saturates disk and CPU.
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

export const PROJECT_ID = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const ID_NAMESPACE = "1234567890abcdef";
export const PROJECT_REVISION = "1".repeat(64);
export const STATUS_SECRET_HASH = "2".repeat(64);

export function catalogEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    directoryName: PROJECT_ID,
    name: "Alpha",
    lifecycle: "active" as const,
    createdAt: "2026-07-18T00:00:00.000Z",
    updatedAt: "2026-07-18T00:00:00.000Z",
    ...overrides,
  };
}

export function activeCatalogEntry(overrides: Record<string, unknown> = {}) {
  return { ...catalogEntry(), lifecycleRevision: 1, ...overrides };
}

export function catalogDocument(overrides: Record<string, unknown> = {}) {
  return {
    version: 1 as const,
    generation: 0,
    idNamespace: ID_NAMESPACE,
    nextProjectOrdinal: 1,
    entries: [],
    deletions: [],
    ...overrides,
  };
}

export function deletionReservation(overrides: Record<string, unknown> = {}) {
  return {
    operationId: "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    operation: "delete" as const,
    state: "reserved" as const,
    projectId: PROJECT_ID,
    lifecycleRevision: 1,
    statusSecretHash: STATUS_SECRET_HASH,
    projectRevision: PROJECT_REVISION,
    priorEntry: activeCatalogEntry(),
    sourceIdentity: { device: "1", inode: "2" },
    ...overrides,
  };
}

export function entry(id: string, name: string): ActiveManagedProjectCatalogEntry {
  return {
    id,
    directoryName: id,
    name,
    lifecycle: "active",
    lifecycleRevision: 1,
    createdAt: "2026-07-18T00:00:00.000Z",
    updatedAt: "2026-07-18T00:00:00.000Z",
  };
}

const temporaryRoots: string[] = [];

/** Creates a temporary directory that {@link removeTemporaryRoots} deletes after the test. */
export async function makeTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

export async function storageConfig(): Promise<ManagedProjectStorageConfig> {
  const root = await makeTemporaryRoot("managed-project-catalog-");
  return resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
}

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
export async function removeTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}
