// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { pastVersionProject } from "@screenshot-studio/core/test-support";
import { parseProject, ProjectMigrationRequiredError, ProjectValidationError, SCHEMA_VERSION } from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

// TEST_PROJECT_MIGRATIONS, restated here: importing test-support would load the model index, which
// waits on this very mock.
vi.mock("./project-migration-registry.js", async () => {
  const { SCHEMA_VERSION } = await import("./schema.js");
  return {
    PROJECT_MIGRATIONS: [{
      from: SCHEMA_VERSION - 1,
      description: "Rename meta.title to meta.name",
      migrate(project: Record<string, unknown>) {
        const { title, ...meta } = project.meta as Record<string, unknown>;
        return { ...project, meta: { ...meta, name: title, schemaVersion: SCHEMA_VERSION } };
      },
    }],
  };
});

describe("parseProject with a migration in the registry", () => {
  it("refuses an older project with its plan instead of migrating it on load", () => {
    let error: unknown;
    try {
      parseProject(pastVersionProject(validProject()));
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ProjectMigrationRequiredError);
    expect(error).toBeInstanceOf(ProjectValidationError);
    expect((error as ProjectMigrationRequiredError).plan).toMatchObject({
      fromVersion: SCHEMA_VERSION - 1,
      toVersion: SCHEMA_VERSION,
    });
    expect((error as Error).message).toContain('"screenshots migrate --dry-run"');
  });

  it("still parses a current project", () => {
    expect(parseProject(validProject()).meta.name).toBe("Sample");
  });
});
