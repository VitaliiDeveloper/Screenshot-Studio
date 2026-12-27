// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { SCHEMA_VERSION, type ProjectMigration } from "@screenshot-studio/core/model";

/**
 * An artificial migration for tests of the migration pipeline, `screenshots migrate`, and the
 * editor's update dialog, since the real registry stays empty until the schema has a second version.
 * The version before the current one is the current document with `meta.name` spelled `meta.title`,
 * so a migrated project must equal its current twin field for field.
 */
export const TEST_PROJECT_MIGRATIONS: readonly ProjectMigration[] = Object.freeze([{
  from: SCHEMA_VERSION - 1,
  description: "Rename meta.title to meta.name",
  migrate(project) {
    const { title, ...meta } = project.meta as Record<string, unknown>;
    return { ...project, meta: { ...meta, name: title, schemaVersion: SCHEMA_VERSION } };
  },
}]);

/** The past-version twin of a current project document, for `TEST_PROJECT_MIGRATIONS`. */
export function pastVersionProject<T extends { meta: object }>(project: T): Record<string, unknown> {
  const { name, ...meta } = project.meta as Record<string, unknown>;
  return { ...project, meta: { ...meta, title: name, schemaVersion: SCHEMA_VERSION - 1 } };
}
