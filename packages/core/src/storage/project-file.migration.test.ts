// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import { parseProject } from "@screenshot-studio/core/model";
import { pastVersionProject, removeTempRoots, TEST_PROJECT_MIGRATIONS } from "@screenshot-studio/core/test-support";
import {
  projectRevision,
  readMigratableProjectSnapshot,
  readProjectSnapshot,
  writeProjectConditionalAtomic,
} from "./project-file.js";
import { project, workspace } from "./project-file-test-fixtures.js";

afterEach(removeTempRoots);

describe("readMigratableProjectSnapshot", () => {
  it("migrates an older file in memory and describes the untouched bytes on disk", async () => {
    const { projectPath } = await workspace("project-migratable-read-");
    const bytes = `${JSON.stringify(pastVersionProject(project("Old")), null, 2)}\n`;
    await writeFile(projectPath, bytes);

    const snapshot = await readMigratableProjectSnapshot(projectPath, { migrations: TEST_PROJECT_MIGRATIONS });

    expect(snapshot.project).toEqual(parseProject(project("Old")));
    expect(snapshot.revision).toBe(projectRevision(bytes));
    expect(snapshot.source).toEqual(JSON.parse(bytes));
    expect(snapshot.migration?.steps).toHaveLength(1);
    expect(await readFile(projectPath, "utf8")).toBe(bytes);
  });

  it("reads a current file like the strict reader, with no migration", async () => {
    const { projectPath } = await workspace("project-migratable-current-");
    await writeFile(projectPath, `${JSON.stringify(project("Now"), null, 2)}\n`);

    const migratable = await readMigratableProjectSnapshot(projectPath, { migrations: TEST_PROJECT_MIGRATIONS });
    const strict = await readProjectSnapshot(projectPath);

    expect(migratable.migration).toBeNull();
    expect(migratable.project).toEqual(strict.project);
    expect(migratable.revision).toBe(strict.revision);
  });

  it("gives the conditional writer the evidence it needs to persist the migration", async () => {
    const { projectPath } = await workspace("project-migratable-write-");
    await writeFile(projectPath, `${JSON.stringify(pastVersionProject(project("Old")), null, 2)}\n`);

    const snapshot = await readMigratableProjectSnapshot(projectPath, { migrations: TEST_PROJECT_MIGRATIONS });
    const persisted = await writeProjectConditionalAtomic(projectPath, snapshot.project, snapshot);

    expect(await readProjectSnapshot(projectPath)).toEqual(persisted);
  });

  it("leaves the strict reader refusing the older file", async () => {
    const { projectPath } = await workspace("project-migratable-strict-");
    await writeFile(projectPath, JSON.stringify(pastVersionProject(project("Old"))));

    await expect(readProjectSnapshot(projectPath)).rejects.toThrow(/Unsupported project schema version 0/);
  });
});
