// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { timingSafeEqual } from "node:crypto";
import { readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { acquireProjectMutationLock, errorCode } from "@screenshot-studio/core/storage";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import type {
  ManagedProjectDeletionComplete,
  ManagedProjectDeletionEvidence,
  ManagedProjectDeletionReservation,
} from "./managed-project-catalog-document.server.js";
import type { ManagedProjectStorageConfig } from "./managed-project-config.server.js";
import {
  ManagedProjectDeletionContinuation,
  type ManagedProjectDeletionFailpoint,
  type ManagedProjectSessionInvalidator,
} from "./managed-project-deletion-continuation.server.js";
import { createDeleteIntent, HASH_PATTERN, sameEntry } from "./managed-project-deletion-intent.server.js";
import { ManagedProjectDeletionJournal } from "./managed-project-deletion-journal.server.js";
import { runThenRelease, withDeletionLease } from "./managed-project-deletion-lease.server.js";
import {
  directoryIdentity,
  ensureManagedDeletionDirectories,
  ownedManagedProjectDirectory,
} from "./managed-project-deletion-storage.server.js";
import {
  withManagedProjectLifecycleLock,
  type ManagedProjectLifecycleLock,
} from "./managed-project-lifecycle-lock.server.js";
import { readManagedProjectTree } from "./managed-project-tree.server.js";
import { isRecord } from "@web/lib/json-guards.js";
import {
  MANAGED_PROJECT_ID_PATTERN,
  MANAGED_PROJECT_RECOVERY_FILE_PATTERN,
  PROJECT_DELETION_OPERATION_ID_PATTERN,
} from "@web/lib/project-ids.js";

export type { ManagedProjectDeletionFailpoint } from "./managed-project-deletion-continuation.server.js";

const NOOP_SESSION_INVALIDATOR: ManagedProjectSessionInvalidator = {
  invalidateManagedProject: () => 0,
};

const PROJECT_FILE = "app-store-screenshots.json";

export interface PermanentlyDeleteManagedProjectInput {
  id: string;
  expectedLifecycleRevision: number;
  expectedProjectRevision: string;
  operationId: string;
  statusSecretHash: string;
}

export interface ReconcileManagedProjectDeletionInput {
  operationId: string;
  statusSecretHash: string;
}

export interface ManagedProjectLifecycleServiceDependencies {
  now?: () => Date;
  rename?: (from: string, to: string) => Promise<void>;
  failpoint?: (point: ManagedProjectDeletionFailpoint) => Promise<void> | void;
}

function sameHash(left: string, right: string): boolean {
  if (!HASH_PATTERN.test(left) || !HASH_PATTERN.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function validateDeletionInput(input: PermanentlyDeleteManagedProjectInput): void {
  if (!MANAGED_PROJECT_ID_PATTERN.test(input.id)) throw new TypeError("Invalid managed project id");
  if (!PROJECT_DELETION_OPERATION_ID_PATTERN.test(input.operationId)) throw new TypeError("Invalid deletion operation id");
  if (!HASH_PATTERN.test(input.expectedProjectRevision)) throw new TypeError("Invalid Project revision");
  if (!HASH_PATTERN.test(input.statusSecretHash)) throw new TypeError("Invalid status secret hash");
  if (!Number.isSafeInteger(input.expectedLifecycleRevision) || input.expectedLifecycleRevision <= 0) {
    throw new TypeError("Invalid lifecycle revision");
  }
}

/**
 * Admits, reports, and recovers permanent deletions of managed projects. Admission and status run
 * under the project's lifecycle lease; the crash-recoverable steps after admission belong to
 * {@link ManagedProjectDeletionContinuation}.
 */
export class ManagedProjectLifecycleService {
  readonly #catalog: ManagedProjectCatalogStore;
  readonly #journal: ManagedProjectDeletionJournal;
  readonly #continuation: ManagedProjectDeletionContinuation;
  readonly #failpoint: (point: ManagedProjectDeletionFailpoint) => Promise<void> | void;

  constructor(
    readonly config: ManagedProjectStorageConfig,
    readonly registry: ManagedProjectSessionInvalidator = NOOP_SESSION_INVALIDATOR,
    dependencies: ManagedProjectLifecycleServiceDependencies = {},
  ) {
    const renameEntry = dependencies.rename ?? rename;
    this.#catalog = new ManagedProjectCatalogStore(config);
    this.#journal = new ManagedProjectDeletionJournal(config, renameEntry);
    this.#failpoint = dependencies.failpoint ?? (() => undefined);
    this.#continuation = new ManagedProjectDeletionContinuation({
      config,
      catalog: this.#catalog,
      journal: this.#journal,
      registry,
      now: dependencies.now ?? (() => new Date()),
      rename: renameEntry,
      failpoint: this.#failpoint,
    });
  }

  async permanentlyDelete(
    input: PermanentlyDeleteManagedProjectInput,
    lifecycleLock?: ManagedProjectLifecycleLock,
  ): Promise<ManagedProjectDeletionComplete> {
    validateDeletionInput(input);
    await ensureManagedDeletionDirectories(this.config);
    return withDeletionLease(this.config, input.id, lifecycleLock, async (lease) => {
      const existing = (await this.#catalog.read()).deletions.find((evidence) =>
        evidence.operationId === input.operationId || evidence.projectId === input.id);
      if (existing) {
        if (existing.operationId !== input.operationId || existing.projectId !== input.id
          || !sameHash(existing.statusSecretHash, input.statusSecretHash)
          || existing.lifecycleRevision !== input.expectedLifecycleRevision
          || existing.projectRevision !== input.expectedProjectRevision) {
          throw new Error("Managed project has a conflicting deletion operation");
        }
        return this.#continuation.run(existing, lease);
      }
      if (await this.#journal.has(input.id)) {
        throw new Error("Managed project has unfinished recovery intent state");
      }
      const reservation = await this.#reserve(input);
      const intent = createDeleteIntent(reservation);
      await this.#journal.write(intent);
      await this.#failpoint("after-intent");
      return this.#continuation.run(reservation, lease, intent);
    });
  }

  async reconcileDeletionOperation(
    input: ReconcileManagedProjectDeletionInput,
    lifecycleLock?: ManagedProjectLifecycleLock,
  ): Promise<ManagedProjectDeletionEvidence | undefined> {
    if (!PROJECT_DELETION_OPERATION_ID_PATTERN.test(input.operationId)) {
      throw new TypeError("Invalid deletion operation id");
    }
    if (!HASH_PATTERN.test(input.statusSecretHash)) {
      throw new TypeError("Invalid status secret hash");
    }
    await ensureManagedDeletionDirectories(this.config);
    const initial = await this.#catalog.getDeletionEvidence(input.operationId);
    if (!initial || !sameHash(initial.statusSecretHash, input.statusSecretHash)) return undefined;
    const authorized = (evidence: ManagedProjectDeletionEvidence | undefined) =>
      evidence?.projectId === initial.projectId && sameHash(evidence.statusSecretHash, input.statusSecretHash)
        ? evidence
        : undefined;
    return withDeletionLease(this.config, initial.projectId, lifecycleLock, async (lease) => {
      const current = authorized(await this.#catalog.getDeletionEvidence(input.operationId));
      if (!current) return undefined;
      if (current.state === "complete") return current;
      try {
        return await this.#continuation.run(current, lease);
      } catch {
        // Status polling reports the last durable step; the next reconcile retries the continuation.
        return authorized(await this.#catalog.getDeletionEvidence(input.operationId));
      }
    });
  }

  async reconcileAll(): Promise<void> {
    await ensureManagedDeletionDirectories(this.config);
    // One stuck record is reported without blocking recovery of the others.
    const errors: unknown[] = [];
    const attempt = (operation: () => Promise<unknown>) => operation().catch((error: unknown) => {
      errors.push(error);
    });
    const evidence = (await this.#catalog.read()).deletions
      .filter((record) => record.state !== "complete");
    for (const record of evidence) {
      await attempt(() => withDeletionLease(this.config, record.projectId, undefined,
        (lease) => this.#continuation.run(record, lease)));
    }
    for (const name of await readdir(this.config.recoveryRoot)) {
      if (!MANAGED_PROJECT_RECOVERY_FILE_PATTERN.test(name)) continue;
      const projectId = name.slice(0, -".json".length);
      await attempt(() => withManagedProjectLifecycleLock(this.config, projectId,
        () => this.#assertDeleteIntentHasEvidence(projectId)));
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "Managed deletion recovery failed for several projects");
  }

  /**
   * Durably reserves the deletion while holding the project's write lock, so writes already in
   * flight drain first and any write that starts after admission is refused.
   */
  async #reserve(input: PermanentlyDeleteManagedProjectInput): Promise<ManagedProjectDeletionReservation> {
    const entry = await this.#catalog.getActive(input.id);
    if (!entry) throw new Error("Managed project is not active");
    if (entry.lifecycleRevision !== input.expectedLifecycleRevision) {
      throw new Error("Managed project lifecycle revision changed");
    }
    const activeDirectory = await ownedManagedProjectDirectory(this.config, this.config.projectsRoot, input.id);
    const projectLock = await acquireProjectMutationLock(join(activeDirectory, PROJECT_FILE));
    return runThenRelease(async () => {
      const current = await this.#catalog.getActive(input.id);
      if (!current || !sameEntry(current, entry)) {
        throw new Error("Managed project lifecycle revision changed while draining writes");
      }
      const snapshot = await readManagedProjectTree(activeDirectory, this.config);
      if (snapshot.revision !== input.expectedProjectRevision) {
        throw new Error("Managed project revision changed before deletion admission");
      }
      const reservation = await this.#catalog.reserveDeletion({
        operationId: input.operationId,
        operation: "delete",
        state: "reserved",
        projectId: input.id,
        lifecycleRevision: input.expectedLifecycleRevision,
        statusSecretHash: input.statusSecretHash,
        projectRevision: input.expectedProjectRevision,
        priorEntry: entry,
        sourceIdentity: await directoryIdentity(activeDirectory),
      });
      await this.#failpoint("after-reservation");
      return reservation;
    }, () => projectLock.release(), "Deletion admission and write-lock release failed");
  }

  /** A delete intent left without unfinished catalog evidence cannot be recovered and is reported. */
  async #assertDeleteIntentHasEvidence(projectId: string): Promise<void> {
    let value: unknown;
    try {
      value = JSON.parse(await readFile(this.#journal.path(projectId), "utf8")) as unknown;
    } catch (error) {
      if (errorCode(error) === "ENOENT") return;
      throw error;
    }
    if (!isRecord(value) || value.operation !== "delete") return;
    if (value.id !== projectId) {
      throw new Error("Managed deletion intent identity does not match its recovery filename");
    }
    const record = (await this.#catalog.read()).deletions.find(
      (candidate) => candidate.projectId === value.id,
    );
    if (!record || record.state === "complete") {
      throw new Error("Orphan managed deletion intent has no recoverable catalog evidence");
    }
  }
}
