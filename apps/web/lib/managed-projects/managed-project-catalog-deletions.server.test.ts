// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, removeTempRoots } from "@screenshot-studio/core/test-support";
import { acquireManagedProjectLifecycleLock } from "./managed-project-lifecycle-lock.server.js";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import { serializeManagedProjectCatalog } from "./managed-project-catalog-document.server.js";
import {
  activeCatalogEntry,
  catalogDocument,
  deletionReservation,
  entry,
  ID_NAMESPACE,
  PROJECT_ID,
  PROJECT_REVISION,
  STATUS_SECRET_HASH,
  storageConfig,
} from "./managed-project-catalog-test-fixtures.js";

afterEach(removeTempRoots);

/** `count` cleanup-pending records for distinct projects, as left by admitted deletions. */
function pendingDeletions(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    operationId: `operation_${index.toString(16).padStart(32, "0")}`,
    operation: "delete" as const,
    state: "cleanup-pending" as const,
    projectId: `project_${index.toString(16).padStart(32, "0")}`,
    lifecycleRevision: 1,
    statusSecretHash: STATUS_SECRET_HASH,
    projectRevision: PROJECT_REVISION,
    sourceIdentity: { device: "1", inode: String(index + 1) },
  }));
}

describe("ManagedProjectCatalogStore deletion evidence", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("does not accept an inserted project id that has deletion evidence", async () => {
    const config = await storageConfig();
    const persisted = `${JSON.stringify({
      ...catalogDocument({ generation: 1 }),
      deletions: [{
        operationId: "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        operation: "delete",
        state: "complete",
        projectId: PROJECT_ID,
        lifecycleRevision: 1,
        statusSecretHash: STATUS_SECRET_HASH,
        projectRevision: PROJECT_REVISION,
        completedAt: "2026-07-19T00:00:00.000Z",
      }],
    }, null, 2)}\n`;
    await writeFile(config.catalogPath, persisted);

    await expect(new ManagedProjectCatalogStore(config).insert(entry(PROJECT_ID, "Reused")))
      .rejects.toThrow(/deletion/i);
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(persisted);
  });

  it("atomically reserves deletion and immediately hides the project from active lookups", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    await store.insert(entry(PROJECT_ID, "Alpha"));

    await expect(store.reserveDeletion(deletionReservation())).resolves.toMatchObject({
      operationId: "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      state: "reserved",
    });

    await expect(store.getActive(PROJECT_ID)).resolves.toBeUndefined();
    await expect(store.listActive()).resolves.toEqual([]);
    await expect(store.getDeletionEvidence("operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
      .resolves.toMatchObject({ projectId: PROJECT_ID, state: "reserved" });
  });

  it("rejects stale or mismatched deletion reservations without changing catalog bytes", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    await store.insert(entry(PROJECT_ID, "Alpha"));
    const before = serializeManagedProjectCatalog(await store.read());

    await expect(store.reserveDeletion(deletionReservation({
      lifecycleRevision: 2,
      priorEntry: activeCatalogEntry({ lifecycleRevision: 2 }),
    })))
      .rejects.toThrow(/lifecycle revision/i);
    await expect(store.reserveDeletion(deletionReservation({ projectRevision: "bad" })))
      .rejects.toThrow(/project revision/i);
    expect(serializeManagedProjectCatalog(await store.read())).toBe(before);
    await expect(store.getActive(PROJECT_ID)).resolves.toMatchObject({ lifecycleRevision: 1 });
  });

  it("commits deletion admission as non-evictable cleanup-pending evidence", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    await store.insert(entry(PROJECT_ID, "Alpha"));
    await store.reserveDeletion(deletionReservation());

    await expect(store.commitDeletion("operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
      .resolves.toMatchObject({ state: "cleanup-pending", projectId: PROJECT_ID });

    await expect(store.get(PROJECT_ID)).resolves.toBeUndefined();
    await expect(store.getDeletionEvidence("operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))
      .resolves.toMatchObject({ state: "cleanup-pending" });
    expect(store).not.toHaveProperty("completeDeletion");
  });

  it("completes pending evidence only with its held lifecycle lease after intent removal", async () => {
    const config = await storageConfig();
    const store = new ManagedProjectCatalogStore(config);
    await store.insert(entry(PROJECT_ID, "Alpha"));
    await store.reserveDeletion(deletionReservation());
    await store.commitDeletion("operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    await mkdir(config.recoveryRoot, { recursive: true });
    const intentPath = join(config.recoveryRoot, `${PROJECT_ID}.json`);
    await writeFile(intentPath, "{}\n");
    const lease = await acquireManagedProjectLifecycleLock(config, PROJECT_ID);
    const forgedLease = { projectId: PROJECT_ID, release: async () => undefined };

    await expect(store.completeDeletionAfterIntentRemoval(
      "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "2026-07-19T00:00:00.000Z",
      forgedLease,
    )).rejects.toThrow(/lifecycle lock must be held/i);

    await expect(store.completeDeletionAfterIntentRemoval(
      "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "2026-07-19T00:00:00.000Z",
      lease,
    )).rejects.toThrow(/recovery intent/i);
    await rm(intentPath);
    await expect(store.completeDeletionAfterIntentRemoval(
      "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "2026-07-19T00:00:00.000Z",
      lease,
    )).resolves.toMatchObject({ state: "complete" });
    await lease.release();
    await expect(store.completeDeletionAfterIntentRemoval(
      "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "2026-07-19T00:00:00.000Z",
      lease,
    )).rejects.toThrow(/lifecycle lock must be held/i);
  });

  it("evicts only the oldest completed status when the 257th operation completes", async () => {
    const config = await storageConfig();
    const completed = Array.from({ length: 256 }, (_, index) => ({
      operationId: `operation_${index.toString(16).padStart(32, "0")}`,
      operation: "delete" as const,
      state: "complete" as const,
      projectId: `project_${index.toString(16).padStart(32, "0")}`,
      lifecycleRevision: 1,
      statusSecretHash: STATUS_SECRET_HASH,
      projectRevision: PROJECT_REVISION,
      completedAt: new Date(index * 1_000).toISOString(),
    }));
    const operationId = `operation_${"f".repeat(32)}`;
    const projectId = `project_${"f".repeat(32)}`;
    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      deletions: [...completed, {
        operationId,
        operation: "delete",
        state: "cleanup-pending",
        projectId,
        lifecycleRevision: 1,
        statusSecretHash: STATUS_SECRET_HASH,
        projectRevision: PROJECT_REVISION,
        sourceIdentity: { device: "1", inode: "999" },
      }],
    })));
    await mkdir(config.recoveryRoot, { recursive: true });
    const store = new ManagedProjectCatalogStore(config);
    const lease = await acquireManagedProjectLifecycleLock(config, projectId);

    await store.completeDeletionAfterIntentRemoval(operationId, new Date(256_000).toISOString(), lease);
    await lease.release();

    const evidence = (await store.read()).deletions;
    expect(evidence).toHaveLength(256);
    expect(evidence).toContainEqual(expect.objectContaining({ operationId, state: "complete" }));
    expect(evidence).not.toContainEqual(expect.objectContaining({
      operationId: "operation_00000000000000000000000000000000",
    }));
  });

  it("rejects new admission at the pending-operation bound without changing catalog bytes", async () => {
    const config = await storageConfig();
    const pending = pendingDeletions(1_000);
    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      entries: [activeCatalogEntry()],
      deletions: pending,
    })));
    const before = await readFile(config.catalogPath, "utf8");

    await expect(new ManagedProjectCatalogStore(config).reserveDeletion(deletionReservation()))
      .rejects.toThrow(/pending deletion limit/i);
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(before);
  });

  it("admits exactly one operation when two stores race for the final pending slot", async () => {
    const config = await storageConfig();
    const pending = pendingDeletions(999);
    const betaId = "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      entries: [activeCatalogEntry(), activeCatalogEntry({
        id: betaId,
        directoryName: betaId,
        name: "Beta",
      })],
      deletions: pending,
    })));
    const first = new ManagedProjectCatalogStore(config);
    const second = new ManagedProjectCatalogStore(config);

    const results = await Promise.allSettled([
      first.reserveDeletion(deletionReservation()),
      second.reserveDeletion(deletionReservation({
        operationId: "operation_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        projectId: betaId,
        priorEntry: activeCatalogEntry({ id: betaId, directoryName: betaId, name: "Beta" }),
      })),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await first.read()).deletions.filter((record) => record.state !== "complete"))
      .toHaveLength(1_000);
  });

  it("keeps the allocator high-water mark after the oldest completed evidence is evicted", async () => {
    const config = await storageConfig();
    const completed = Array.from({ length: 256 }, (_, index) => ({
      operationId: `operation_${(index + 2).toString(16).padStart(32, "0")}`,
      operation: "delete" as const,
      state: "complete" as const,
      projectId: `project_${ID_NAMESPACE}${(index + 2).toString(16).padStart(16, "0")}`,
      lifecycleRevision: 1,
      statusSecretHash: STATUS_SECRET_HASH,
      projectRevision: PROJECT_REVISION,
      completedAt: new Date(index * 1_000).toISOString(),
    }));
    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      nextProjectOrdinal: 258,
      deletions: completed,
    })));

    await expect(new ManagedProjectCatalogStore(config).reserveProjectId()).resolves.toBe(
      `project_${ID_NAMESPACE}0000000000000102`,
    );
  });

  it("never lets publication rollback remove a deletion-reserved entry", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    await store.insert(entry(PROJECT_ID, "Alpha"));
    await store.reserveDeletion(deletionReservation());

    await expect(store.removeActive(PROJECT_ID, 1)).rejects.toThrow(/deletion/i);
    await expect(store.read()).resolves.toMatchObject({ entries: [{ id: PROJECT_ID }] });
  });
});
