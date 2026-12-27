// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseProject, ProjectMigrationRequiredError, SCHEMA_VERSION } from "@screenshot-studio/core/model";
import {
  acquireProjectMutationLock,
  ProjectRevisionConflictError,
  projectRevision,
  readProjectSnapshot,
  serializeProject,
} from "@screenshot-studio/core/storage";
import {
  DURABLE_SCENARIO_TIMEOUT_MS,
  makeTempRoot,
  pastVersionProject,
  removeTempRoots,
  TEST_PROJECT_MIGRATIONS,
} from "@screenshot-studio/core/test-support";
import { migrateProjectFile } from "./project-migration-service.js";

const recovery = vi.hoisted(() => ({ failWith: undefined as unknown }));

vi.mock("./capture-import-recovery.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./capture-import-recovery.js")>();
  return {
    ...actual,
    reconcileCaptureImport: async (...args: Parameters<typeof actual.reconcileCaptureImport>) => {
      if (recovery.failWith) throw recovery.failWith;
      return actual.reconcileCaptureImport(...args);
    },
  };
});

afterEach(async () => {
  recovery.failWith = undefined;
  await removeTempRoots();
});

const current = {
  meta: { name: "Shop", schemaVersion: SCHEMA_VERSION },
  fonts: [],
  preferredExportLayoutId: "main",
  layouts: [{
    id: "main",
    name: "Main",
    mode: "isolated",
    screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 1320, height: 2868 },
      background: { type: "solid", color: "#FFFFFF" },
      elements: [],
    }],
  }],
};

async function projectFile(document: unknown): Promise<{ path: string; bytes: string }> {
  const path = join(await makeTempRoot("project-migration-"), "app-store-screenshots.json");
  const bytes = `${JSON.stringify(document, null, 2)}\n`;
  await writeFile(path, bytes);
  return { path, bytes };
}

const options = { migrations: TEST_PROJECT_MIGRATIONS };

describe("migrateProjectFile", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("rewrites an older project in the current version and reports every changed field", async () => {
    const { path } = await projectFile(pastVersionProject(current));

    const result = await migrateProjectFile(path, options);

    const written = await readFile(path, "utf8");
    expect(written).toBe(serializeProject(parseProject(current)));
    expect(result).toMatchObject({ written: true, revision: projectRevision(written) });
    expect(result.plan).toMatchObject({ fromVersion: SCHEMA_VERSION - 1, toVersion: SCHEMA_VERSION });
    expect(result.changes).toEqual(expect.arrayContaining([
      { kind: "removed", path: "meta.title", before: "Shop" },
      { kind: "changed", path: "meta.schemaVersion", before: SCHEMA_VERSION - 1, after: SCHEMA_VERSION },
      { kind: "added", path: "meta.name", after: "Shop" },
    ]));
  });

  it("previews the same change without writing and without waiting for the lock", async () => {
    const { path, bytes } = await projectFile(pastVersionProject(current));
    const lock = await acquireProjectMutationLock(path);
    try {
      const preview = await migrateProjectFile(path, { ...options, dryRun: true });

      expect(preview).toMatchObject({ written: false, revision: projectRevision(bytes) });
      expect(preview.changes.map((change) => change.path)).toEqual([
        "meta.schemaVersion",
        "meta.title",
        "meta.name",
        "layouts[0].screens[0].direction",
      ]);
    } finally {
      await lock.release();
    }
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("writes only under the project mutation lock", async () => {
    const { path, bytes } = await projectFile(pastVersionProject(current));
    const lock = await acquireProjectMutationLock(path);
    try {
      await expect(migrateProjectFile(path, { ...options, lockOptions: { timeoutMs: 0 } }))
        .rejects.toThrow(/Timed out.*project mutation lock/i);
    } finally {
      await lock.release();
    }
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("keeps the bytes of a project that is already current", async () => {
    const { path, bytes } = await projectFile(current);

    const result = await migrateProjectFile(path, options);

    expect(result).toEqual({
      projectPath: path,
      plan: null,
      changes: [],
      written: false,
      revision: projectRevision(bytes),
    });
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("refuses a file that changed since the person reviewed it", async () => {
    const { path, bytes } = await projectFile(pastVersionProject(current));

    await expect(migrateProjectFile(path, { ...options, expectedRevision: "reviewed-elsewhere" }))
      .rejects.toBeInstanceOf(ProjectRevisionConflictError);
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("never overwrites a writer that skipped the lock between the read and the replace", async () => {
    const { path } = await projectFile(pastVersionProject(current));
    const outside = `${JSON.stringify(pastVersionProject({ ...current, meta: { ...current.meta, name: "Edited" } }))}\n`;

    await expect(migrateProjectFile(path, {
      ...options,
      fileDependencies: { beforeDestinationRevalidation: async () => { await writeFile(path, outside); } },
    })).rejects.toBeInstanceOf(ProjectRevisionConflictError);
    expect(await readFile(path, "utf8")).toBe(outside);
  });

  it("refuses a newer project with update advice and leaves it untouched", async () => {
    const { path, bytes } = await projectFile({ ...current, meta: { ...current.meta, schemaVersion: SCHEMA_VERSION + 1 } });

    await expect(migrateProjectFile(path, options)).rejects.toThrow(/newer than this build supports.*Update the Screenshot Studio CLI/);
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("does not answer an interrupted capture import with advice to migrate", async () => {
    const { path, bytes } = await projectFile(pastVersionProject(current));
    recovery.failWith = new ProjectMigrationRequiredError({ fromVersion: 0, toVersion: 1, steps: [] });

    await expect(migrateProjectFile(path, options)).rejects.toThrow(/interrupted capture import/);
    expect(await readFile(path, "utf8")).toBe(bytes);
    await expect(readProjectSnapshot(path)).rejects.toThrow(/schema version 0/);
  });
});
