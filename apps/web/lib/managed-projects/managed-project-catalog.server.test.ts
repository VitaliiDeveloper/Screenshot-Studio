// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import { serializeManagedProjectCatalog } from "./managed-project-catalog-document.server.js";
import {
  catalogDocument,
  catalogEntry,
  entry,
  ID_NAMESPACE,
  PROJECT_ID,
  storageConfig,
} from "./managed-project-catalog-test-fixtures.js";

afterEach(removeTempRoots);

describe("ManagedProjectCatalogStore", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("atomically reserves monotonic opaque project ids without reuse", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig(), {
      createIdNamespace: () => "1234567890abcdef",
    });

    await expect(store.reserveProjectId()).resolves.toBe(
      "project_1234567890abcdef0000000000000001",
    );
    await expect(store.reserveProjectId()).resolves.toBe(
      "project_1234567890abcdef0000000000000002",
    );
    await expect(store.read()).resolves.toMatchObject({
      idNamespace: "1234567890abcdef",
      nextProjectOrdinal: 3,
    });
  });

  // Lock waiters poll every 50 ms, so 40 serialized reservations need seconds on slow CI disks.
  it("preserves every ordinal across concurrent reservations from independent stores", async () => {
    const config = await storageConfig();
    const first = new ManagedProjectCatalogStore(config, { createIdNamespace: () => ID_NAMESPACE });
    const second = new ManagedProjectCatalogStore(config, { createIdNamespace: () => ID_NAMESPACE });

    const ids = await Promise.all(Array.from({ length: 40 }, (_, index) =>
      (index % 2 === 0 ? first : second).reserveProjectId()));

    expect(new Set(ids).size).toBe(40);
    expect([...ids].sort()).toEqual(Array.from({ length: 40 }, (_, index) =>
      `project_${ID_NAMESPACE}${(index + 1).toString(16).padStart(16, "0")}`));
    await expect(first.read()).resolves.toMatchObject({ nextProjectOrdinal: 41 });
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("rejects a symlinked configured root before creating catalog state in its target", async () => {
    const container = await makeTempRoot("managed-project-catalog-root-");
    const outside = join(container, "outside");
    const declared = join(container, "declared");
    await mkdir(outside);
    await symlink(outside, declared);
    const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: declared });

    await expect(new ManagedProjectCatalogStore(config).read()).rejects.toThrow(/storage root/i);
    await expect(readdir(outside)).resolves.toEqual([]);
  });

  it.each([
    ["an incomplete pre-release version-one catalog", `${JSON.stringify({
      version: 1,
      entries: [catalogEntry()],
    })}\n`],
    ["a complete version-two catalog", `${JSON.stringify({
      ...catalogDocument(),
      version: 2,
    })}\n`],
    ["the abandoned lifecycle catalog", `${JSON.stringify({
      version: 2,
      generation: 0,
      entries: [],
      lifecycleCommits: [],
    })}\n`],
    ["malformed JSON", "not JSON"],
  ])("rejects %s without rewriting persisted bytes", async (_case, persisted) => {
    const config = await storageConfig();
    await writeFile(config.catalogPath, persisted);

    await expect(new ManagedProjectCatalogStore(config).read()).rejects.toThrow();
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(persisted);
  });

  it("initializes an empty catalog and reloads it after a restart", async () => {
    const config = await storageConfig();
    const first = new ManagedProjectCatalogStore(config);

    await expect(first.list()).resolves.toEqual([]);
    await first.insert(entry(PROJECT_ID, "Alpha"));

    await expect(new ManagedProjectCatalogStore(config).get(PROJECT_ID)).resolves.toMatchObject({
      id: PROJECT_ID,
      name: "Alpha",
    });
  });

  it("rejects duplicate ids", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    await store.insert(entry(PROJECT_ID, "Alpha"));

    await expect(store.insert(entry(PROJECT_ID, "Again"))).rejects.toThrow(/duplicate/i);
  });

  it("preserves both entries from concurrent inserts", async () => {
    const store = new ManagedProjectCatalogStore(await storageConfig());
    const alpha = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const beta = "project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    await Promise.all([
      store.insert(entry(alpha, "Alpha")),
      store.insert(entry(beta, "Beta")),
    ]);

    await expect(store.list()).resolves.toMatchObject([
      { id: alpha, name: "Alpha" },
      { id: beta, name: "Beta" },
    ]);
  });

  it("rejects generation and id ordinal overflow before changing catalog bytes", async () => {
    const config = await storageConfig();
    const maximum = Number.MAX_SAFE_INTEGER;
    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      generation: maximum,
    })));
    const generationBytes = await readFile(config.catalogPath, "utf8");
    await expect(new ManagedProjectCatalogStore(config).insert(entry(PROJECT_ID, "Alpha")))
      .rejects.toThrow(/generation/i);
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(generationBytes);

    await writeFile(config.catalogPath, serializeManagedProjectCatalog(catalogDocument({
      generation: 1,
      nextProjectOrdinal: maximum,
    })));
    const ordinalBytes = await readFile(config.catalogPath, "utf8");
    await expect(new ManagedProjectCatalogStore(config).reserveProjectId())
      .rejects.toThrow(/ordinal/i);
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(ordinalBytes);
  });

  it("keeps the previous catalog bytes when staging a write fails", async () => {
    const config = await storageConfig();
    const stable = new ManagedProjectCatalogStore(config);
    await stable.insert(entry(PROJECT_ID, "Alpha"));
    const previous = await readFile(config.catalogPath, "utf8");
    const failing = new ManagedProjectCatalogStore(config, {
      writeStageFile: async () => { throw new Error("injected stage-write failure"); },
    });

    await expect(failing.insert(entry("project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "Beta"))).rejects.toThrow(
      "injected stage-write failure",
    );
    await expect(readFile(config.catalogPath, "utf8")).resolves.toBe(previous);
    await expect(failing.list()).resolves.toMatchObject([{ id: PROJECT_ID, name: "Alpha" }]);
  });

  it("keeps the previous readable catalog when rename fails", async () => {
    const config = await storageConfig();
    const stable = new ManagedProjectCatalogStore(config);
    await stable.insert(entry(PROJECT_ID, "Alpha"));
    const failing = new ManagedProjectCatalogStore(config, {
      rename: async () => { throw new Error("injected rename failure"); },
    });

    await expect(failing.insert(entry("project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "Beta"))).rejects.toThrow(
      "injected rename failure",
    );
    await expect(new ManagedProjectCatalogStore(config).list()).resolves.toMatchObject([
      { id: PROJECT_ID, name: "Alpha" },
    ]);
  });
});
