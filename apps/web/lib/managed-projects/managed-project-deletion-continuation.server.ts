// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { syncDirectoryBestEffort } from "@screenshot-studio/core/storage";
import type { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import type {
  ManagedProjectDeletionComplete,
  ManagedProjectDeletionEvidence,
  ManagedProjectDeletionPending,
  ManagedProjectDeletionReservation,
} from "./managed-project-catalog-document.server.js";
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import {
  createDeleteIntent,
  sameIdentity,
  tombstoneName,
  type ManagedProjectDeleteIntent,
} from "./managed-project-deletion-intent.server.js";
import type { ManagedProjectDeletionJournal } from "./managed-project-deletion-journal.server.js";
import {
  directoryIdentity,
  ownedDeletionTombstone,
  ownedManagedProjectDirectory,
  pathExists,
} from "./managed-project-deletion-storage.server.js";
import type { ManagedProjectLifecycleLock } from "./managed-project-lifecycle-lock.server.js";
import { readManagedProjectTree } from "./managed-project-tree.server.js";

export interface ManagedProjectSessionInvalidator {
  invalidateManagedProject(projectId: string): number;
}

export type ManagedProjectDeletionFailpoint =
  | "after-reservation"
  | "after-intent"
  | "after-directory-move"
  | "after-quarantined-journal"
  | "after-catalog-commit"
  | "after-catalog-journal"
  | "after-session-invalidation"
  | "after-tombstone-removal"
  | "after-tombstone-journal"
  | "after-intent-removal";

export interface ManagedProjectDeletionContinuationDependencies {
  config: ManagedProjectStorageConfig;
  catalog: ManagedProjectCatalogStore;
  journal: ManagedProjectDeletionJournal;
  registry: ManagedProjectSessionInvalidator;
  now: () => Date;
  rename: (from: string, to: string) => Promise<void>;
  failpoint: (point: ManagedProjectDeletionFailpoint) => Promise<void> | void;
}

function canonicalTimestamp(value: Date): string {
  const timestamp = value.toISOString();
  if (Number.isNaN(value.valueOf())) throw new TypeError("Deletion clock returned an invalid date");
  return timestamp;
}

/**
 * Drives an admitted deletion forward from its last durable step. Every step is idempotent and
 * re-checks the catalog evidence, the recovery intent phase, and the on-disk directories, so the
 * same continuation finishes a first attempt, a retried request, or startup reconciliation.
 */
export class ManagedProjectDeletionContinuation {
  readonly #deps: ManagedProjectDeletionContinuationDependencies;

  constructor(dependencies: ManagedProjectDeletionContinuationDependencies) {
    this.#deps = dependencies;
  }

  async run(
    initialEvidence: ManagedProjectDeletionEvidence,
    lease: ManagedProjectLifecycleLock,
    suppliedIntent?: ManagedProjectDeleteIntent,
  ): Promise<ManagedProjectDeletionComplete> {
    if (initialEvidence.state === "complete") return initialEvidence;
    let evidence: ManagedProjectDeletionEvidence = initialEvidence;
    let intent = suppliedIntent ?? await this.#deps.journal.read(evidence);
    if (evidence.state === "reserved") {
      ({ evidence, intent } = await this.#quarantineAndCommit(evidence, intent));
    }
    return this.#cleanUp(evidence, intent, lease);
  }

  /** Moves the reserved source into its tombstone and commits the catalog removal. */
  async #quarantineAndCommit(
    evidence: ManagedProjectDeletionReservation,
    journaledIntent: ManagedProjectDeleteIntent | undefined,
  ): Promise<{ evidence: ManagedProjectDeletionPending; intent: ManagedProjectDeleteIntent }> {
    const { config, catalog, journal, failpoint } = this.#deps;
    const { activePath, quarantinePath } = this.#paths(evidence);
    const activeExists = await pathExists(activePath);
    const quarantineExists = await pathExists(quarantinePath);
    let intent = journaledIntent;
    if (!intent) {
      assertRecoveryState(evidence, intent, activeExists, quarantineExists);
      const active = await ownedManagedProjectDirectory(config, config.projectsRoot, evidence.projectId);
      if (!sameIdentity(await directoryIdentity(active), evidence.sourceIdentity)) {
        throw new Error("Deletion reservation source identity changed");
      }
      const snapshot = await readManagedProjectTree(active, config);
      if (snapshot.revision !== evidence.projectRevision) {
        throw new Error("Deletion reservation Project revision changed");
      }
      intent = createDeleteIntent(evidence);
      await journal.write(intent);
    }
    assertRecoveryState(evidence, intent, activeExists, quarantineExists);
    if (activeExists) {
      const active = await ownedManagedProjectDirectory(config, config.projectsRoot, evidence.projectId);
      if (!sameIdentity(await directoryIdentity(active), evidence.sourceIdentity)
        || (await readManagedProjectTree(active, config)).revision !== evidence.projectRevision) {
        throw new Error("Managed deletion source changed before quarantine");
      }
      if (await pathExists(quarantinePath)) throw new Error("Managed deletion tombstone destination exists");
      await this.#deps.rename(active, quarantinePath);
      await failpoint("after-directory-move");
      await syncDirectoryBestEffort(config.projectsRoot);
      await syncDirectoryBestEffort(config.tombstonesRoot);
    }
    const quarantine = await ownedDeletionTombstone(config, evidence.projectId, evidence.operationId);
    const quarantineIdentity = await directoryIdentity(quarantine);
    if (!sameIdentity(quarantineIdentity, evidence.sourceIdentity)) {
      throw new Error("Managed deletion tombstone identity changed");
    }
    await readManagedProjectTree(quarantine, config);
    intent.tombstoneIdentity = quarantineIdentity;
    intent.phase = "quarantined";
    await journal.write(intent);
    await failpoint("after-quarantined-journal");
    const committed = await catalog.commitDeletion(evidence.operationId);
    if (committed.state !== "cleanup-pending") {
      throw new Error("Managed deletion catalog commit returned an invalid state");
    }
    await failpoint("after-catalog-commit");
    intent.phase = "catalog-removed";
    await journal.write(intent);
    await failpoint("after-catalog-journal");
    return { evidence: committed, intent };
  }

  /** Invalidates sessions, removes the tombstone and intent, then records completion. */
  async #cleanUp(
    evidence: ManagedProjectDeletionEvidence,
    journaledIntent: ManagedProjectDeleteIntent | undefined,
    lease: ManagedProjectLifecycleLock,
  ): Promise<ManagedProjectDeletionComplete> {
    const { config, journal, failpoint } = this.#deps;
    if (evidence.state !== "cleanup-pending") {
      throw new Error("Managed deletion did not reach cleanup-pending state");
    }
    const intent = journaledIntent ?? await journal.read(evidence);
    const { activePath, quarantinePath } = this.#paths(evidence);
    const activeExists = await pathExists(activePath);
    const quarantineExists = await pathExists(quarantinePath);
    assertRecoveryState(evidence, intent, activeExists, quarantineExists);
    if (!intent) return this.#complete(evidence, lease);
    if (intent.phase === "quarantined") {
      intent.phase = "catalog-removed";
      await journal.write(intent);
      await failpoint("after-catalog-journal");
    }
    this.#deps.registry.invalidateManagedProject(evidence.projectId);
    await failpoint("after-session-invalidation");
    if (quarantineExists) {
      const quarantine = await ownedDeletionTombstone(config, evidence.projectId, evidence.operationId);
      const expectedIdentity = intent.tombstoneIdentity ?? intent.sourceIdentity;
      if (!sameIdentity(await directoryIdentity(quarantine), expectedIdentity)) {
        throw new Error("Managed deletion tombstone no longer matches recovery intent");
      }
      // An interrupted removal may already have unlinked the Project document, so the identity is the proof.
      await rm(quarantine, { recursive: true, force: false });
      await syncDirectoryBestEffort(config.tombstonesRoot);
      await failpoint("after-tombstone-removal");
    }
    intent.phase = "tombstone-removed";
    await journal.write(intent);
    await failpoint("after-tombstone-journal");
    await journal.remove(evidence.projectId);
    await failpoint("after-intent-removal");
    return this.#complete(evidence, lease);
  }

  #complete(
    evidence: ManagedProjectDeletionEvidence,
    lease: ManagedProjectLifecycleLock,
  ): Promise<ManagedProjectDeletionComplete> {
    return this.#deps.catalog.completeDeletionAfterIntentRemoval(
      evidence.operationId,
      canonicalTimestamp(this.#deps.now()),
      lease,
    );
  }

  #paths(evidence: ManagedProjectDeletionEvidence): { activePath: string; quarantinePath: string } {
    const { projectsRoot, tombstonesRoot } = this.#deps.config;
    return {
      activePath: join(projectsRoot, evidence.projectId),
      quarantinePath: join(tombstonesRoot, tombstoneName(evidence.projectId, evidence.operationId)),
    };
  }
}

/** Rejects any combination of evidence state, intent phase, and directories that no crash can produce. */
function assertRecoveryState(
  evidence: ManagedProjectDeletionEvidence,
  intent: ManagedProjectDeleteIntent | undefined,
  activeExists: boolean,
  quarantineExists: boolean,
): void {
  if (activeExists && quarantineExists) {
    throw new Error("Managed deletion recovery directory state is inconsistent");
  }
  if (evidence.state === "complete") {
    if (intent || activeExists || quarantineExists) {
      throw new Error("Completed deletion retains recovery state");
    }
    return;
  }
  if (evidence.state === "reserved") {
    if (!intent) {
      if (activeExists && !quarantineExists) return;
    } else if (intent.phase === "prepared") {
      if (activeExists !== quarantineExists) return;
    } else if (intent.phase === "quarantined") {
      if (!activeExists && quarantineExists) return;
    }
    throw new Error("Deletion reservation phase and directory state are inconsistent");
  }
  if (activeExists) {
    throw new Error("Deletion cleanup phase cannot retain an active directory");
  }
  if (!intent) {
    if (!quarantineExists) return;
  } else if (intent.phase === "quarantined") {
    if (quarantineExists) return;
  } else if (intent.phase === "catalog-removed") {
    return;
  } else if (intent.phase === "tombstone-removed") {
    if (!quarantineExists) return;
  }
  throw new Error("Deletion cleanup phase and directory state are inconsistent");
}
