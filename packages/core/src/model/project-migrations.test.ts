// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { pastVersionProject, TEST_PROJECT_MIGRATIONS } from "@screenshot-studio/core/test-support";
import {
  migrateProject,
  migrateProjectData,
  parseProject,
  planProjectMigration,
  PROJECT_MIGRATIONS,
  ProjectValidationError,
  SCHEMA_VERSION,
  type ProjectMigration,
} from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

const renameStep = TEST_PROJECT_MIGRATIONS[0]!;

describe("project migrations", () => {
  it("leaves a current project and a version-less one to strict validation", () => {
    expect(planProjectMigration(validProject(), TEST_PROJECT_MIGRATIONS)).toBeNull();
    const versionless = { ...validProject(), meta: { name: "Sample" } };
    expect(planProjectMigration(versionless, TEST_PROJECT_MIGRATIONS)).toBeNull();
    expect(migrateProjectData(versionless, TEST_PROJECT_MIGRATIONS).data).toBe(versionless);
  });

  it("plans every step from the file's version to the current one", () => {
    expect(planProjectMigration(pastVersionProject(validProject()), TEST_PROJECT_MIGRATIONS)).toEqual({
      fromVersion: SCHEMA_VERSION - 1,
      toVersion: SCHEMA_VERSION,
      steps: [{ from: SCHEMA_VERSION - 1, to: SCHEMA_VERSION, description: "Rename meta.title to meta.name" }],
    });
  });

  it("migrates a past-version document to exactly its strictly parsed current twin", () => {
    const past = pastVersionProject(validProject());
    const before = structuredClone(past);

    const { project, plan } = migrateProject(past, TEST_PROJECT_MIGRATIONS);

    // The renderer reads only the validated Project, so equal data renders equal pixels.
    expect(project).toEqual(parseProject(validProject()));
    expect(plan?.fromVersion).toBe(SCHEMA_VERSION - 1);
    expect(past).toEqual(before);
  });

  it("runs on a copy, so a step that mutates its input cannot change the caller's value", () => {
    const past = pastVersionProject(validProject());
    const before = structuredClone(past);
    const mutating: ProjectMigration = {
      ...renameStep,
      migrate(project) {
        const meta = project.meta as Record<string, unknown>;
        meta.name = meta.title;
        delete meta.title;
        meta.schemaVersion = SCHEMA_VERSION;
        return project;
      },
    };

    expect(migrateProject(past, [mutating]).project).toEqual(parseProject(validProject()));
    expect(past).toEqual(before);
  });

  it("rejects a step that does not write the next schema version", () => {
    const stale: ProjectMigration = { ...renameStep, migrate: (project) => project };

    expect(() => migrateProjectData(pastVersionProject(validProject()), [stale])).toThrow(
      `Project migration from version ${SCHEMA_VERSION - 1} wrote schema version ${SCHEMA_VERSION - 1} instead of ${SCHEMA_VERSION}`,
    );
  });

  it("reports a migrated document that fails strict validation", () => {
    const past = pastVersionProject(validProject());
    delete (past.meta as Record<string, unknown>).title;

    let error: unknown;
    try {
      migrateProject(past, TEST_PROJECT_MIGRATIONS);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ProjectValidationError);
    expect((error as Error).message).toMatch(/^Migrated project is invalid:\n {2}• meta\.name: /);
  });

  it.each([
    ["has a gap", [{ ...renameStep, from: SCHEMA_VERSION - 3 }, renameStep]],
    ["stops short of the current version", [{ ...renameStep, from: SCHEMA_VERSION - 2 }]],
  ])("refuses a chain that %s", (_case, chain) => {
    expect(() => planProjectMigration(pastVersionProject(validProject()), chain)).toThrow(/migration/);
  });

  it("names the readable range when an older version has no migration", () => {
    const tooOld = { ...validProject(), meta: { name: "Sample", schemaVersion: SCHEMA_VERSION - 2 } };

    expect(() => planProjectMigration(tooOld, TEST_PROJECT_MIGRATIONS)).toThrow(
      `Unsupported project schema version ${SCHEMA_VERSION - 2}. This build reads versions ${SCHEMA_VERSION - 1} `
      + `to ${SCHEMA_VERSION} and has no migration from version ${SCHEMA_VERSION - 2}.`,
    );
  });

  it("ships a valid production chain that ends at the current schema version", () => {
    expect(Object.isFrozen(PROJECT_MIGRATIONS)).toBe(true);
    expect(PROJECT_MIGRATIONS.at(-1)?.from ?? SCHEMA_VERSION - 1).toBe(SCHEMA_VERSION - 1);
    expect(() => planProjectMigration({ meta: { schemaVersion: SCHEMA_VERSION + 1 } })).toThrow(/newer/);
  });
});
