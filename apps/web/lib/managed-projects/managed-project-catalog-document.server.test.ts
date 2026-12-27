// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  parseManagedProjectCatalog,
  serializeManagedProjectCatalog,
} from "./managed-project-catalog-document.server.js";
import {
  activeCatalogEntry,
  catalogDocument,
  deletionReservation,
  ID_NAMESPACE,
  PROJECT_ID,
  STATUS_SECRET_HASH,
} from "./managed-project-catalog-test-fixtures.js";

describe("parseManagedProjectCatalog", () => {
  it("parses and serializes the strict version-one catalog deterministically", () => {
    const laterId = "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const catalog = parseManagedProjectCatalog(catalogDocument({
      entries: [
        activeCatalogEntry({ id: laterId, directoryName: laterId }),
        activeCatalogEntry(),
      ],
    }));

    expect(catalog).toMatchObject({
      version: 1,
      generation: 0,
      idNamespace: ID_NAMESPACE,
      nextProjectOrdinal: 1,
      deletions: [],
    });
    expect(catalog.entries).toEqual([
      activeCatalogEntry({ id: laterId, directoryName: laterId }),
      activeCatalogEntry(),
    ]);
    expect(serializeManagedProjectCatalog(catalog)).toBe(`${JSON.stringify({
      version: 1,
      generation: 0,
      idNamespace: ID_NAMESPACE,
      nextProjectOrdinal: 1,
      entries: [activeCatalogEntry(), activeCatalogEntry({ id: laterId, directoryName: laterId })],
      deletions: [],
    }, null, 2)}\n`);
  });

  it("rejects the unshipped long-lived trashed catalog state", () => {
    expect(() => parseManagedProjectCatalog(catalogDocument({
      entries: [activeCatalogEntry(), activeCatalogEntry({
        id: "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        directoryName: "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        lifecycle: "trashed",
        trashedAt: "2026-07-19T00:00:00.000Z",
      })],
    }))).toThrow(/unknown|lifecycle/i);
  });

  it.each([
    ["a version mismatch", catalogDocument({ version: 2 })],
    ["the incomplete pre-release version-one shape", { version: 1, entries: [] }],
    ["the abandoned lifecycle shape", {
      version: 2, generation: 0, entries: [], lifecycleCommits: [],
    }],
    ["a malformed timestamp", catalogDocument({
      entries: [activeCatalogEntry({ createdAt: "tomorrow" })],
    })],
    ["duplicate ids", catalogDocument({ entries: [activeCatalogEntry(), activeCatalogEntry()] })],
    ["an invalid directory name", catalogDocument({
      entries: [activeCatalogEntry({ directoryName: "other" })],
    })],
    ["an unknown lifecycle", catalogDocument({
      entries: [activeCatalogEntry({ lifecycle: "trashed" })],
    })],
    ["unknown top-level properties", catalogDocument({ future: true })],
    ["unknown entry properties", catalogDocument({
      entries: [activeCatalogEntry({ future: true })],
    })],
    ["a negative generation", catalogDocument({ generation: -1 })],
    ["an invalid id namespace", catalogDocument({ idNamespace: "not-opaque" })],
    ["a zero next ordinal", catalogDocument({ nextProjectOrdinal: 0 })],
    ["a next ordinal that can reuse a known id", catalogDocument({
      nextProjectOrdinal: 1,
      entries: [activeCatalogEntry({
        id: "project_1234567890abcdef0000000000000001",
        directoryName: "project_1234567890abcdef0000000000000001",
      })],
    })],
    ["a zero lifecycle revision", catalogDocument({ entries: [activeCatalogEntry({ lifecycleRevision: 0 })] })],
    ["a malformed deletion record", catalogDocument({ deletions: [{ operationId: "bad" }] })],
    ["a reservation without its live entry", catalogDocument({ deletions: [deletionReservation()] })],
    ["a reservation whose prior entry differs from the live entry", catalogDocument({
      entries: [activeCatalogEntry()],
      deletions: [deletionReservation({ priorEntry: activeCatalogEntry({ name: "Forged" }) })],
    })],
    ["a terminal record for a live entry", catalogDocument({
      entries: [activeCatalogEntry()],
      deletions: [{
        operationId: "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        operation: "delete",
        state: "cleanup-pending",
        projectId: PROJECT_ID,
        lifecycleRevision: 1,
        statusSecretHash: STATUS_SECRET_HASH,
      }],
    })],
    ["multiple deletion records for one project", catalogDocument({
      deletions: [
        { ...deletionReservation(), state: "cleanup-pending" },
        {
          ...deletionReservation({ operationId: "operation_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" }),
          state: "cleanup-pending",
        },
      ],
    })],
  ])("rejects %s", (_description, value) => {
    expect(() => parseManagedProjectCatalog(value)).toThrow();
  });
});
