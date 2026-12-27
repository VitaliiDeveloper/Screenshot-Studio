// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { Project } from "./schema.js";
import { SCHEMA_VERSION } from "./schema.js";
import { ProjectValidationError, validateProjectData } from "./project-parse.js";
import { PROJECT_MIGRATIONS } from "./project-migration-registry.js";

export type ProjectJsonObject = Record<string, unknown>;

/** One upgrade of raw project JSON from schema version `from` to `from + 1`, run before strict validation. */
export interface ProjectMigration {
  readonly from: number;
  /** One line for people: what the step changes in the file. */
  readonly description: string;
  /** Returns the document at version `from + 1`, `meta.schemaVersion` included. */
  readonly migrate: (project: ProjectJsonObject) => ProjectJsonObject;
}

export { PROJECT_MIGRATIONS };

export interface ProjectMigrationStep {
  from: number;
  to: number;
  description: string;
}

export interface ProjectMigrationPlan {
  fromVersion: number;
  toVersion: number;
  steps: ProjectMigrationStep[];
}

/** Thrown by the strict readers for an older project this build can migrate; they never migrate it. */
export class ProjectMigrationRequiredError extends ProjectValidationError {
  constructor(readonly plan: ProjectMigrationPlan) {
    super(
      `Project schema version ${plan.fromVersion} is older than this build's version ${plan.toVersion}. `
      + 'Review the update with "screenshots migrate --dry-run", then run "screenshots migrate" to rewrite '
      + "the file, or open the project in the editor and confirm the update there.",
      "",
    );
    this.name = "ProjectMigrationRequiredError";
  }
}

function isJsonObject(value: unknown): value is ProjectJsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The document's `meta.schemaVersion` when it is a finite number; anything else is left to strict validation. */
export function projectSchemaVersion(raw: unknown): number | undefined {
  if (!isJsonObject(raw) || !isJsonObject(raw.meta)) return undefined;
  const version = raw.meta.schemaVersion;
  return typeof version === "number" && Number.isFinite(version) ? version : undefined;
}

function assertMigrationChain(migrations: readonly ProjectMigration[]): void {
  if (migrations.length === 0) return;
  const first = migrations[0]!.from;
  migrations.forEach((migration, index) => {
    if (!Number.isInteger(migration.from) || migration.from !== first + index) {
      throw new Error(`Project migrations must be consecutive versions; step ${index} starts at ${migration.from}`);
    }
  });
  const last = migrations.at(-1)!.from;
  if (last + 1 !== SCHEMA_VERSION) {
    throw new Error(`The last project migration writes version ${last + 1}, but this build's schema is version ${SCHEMA_VERSION}`);
  }
}

function readableVersions(migrations: readonly ProjectMigration[]): string {
  const oldest = migrations[0]?.from ?? SCHEMA_VERSION;
  return oldest === SCHEMA_VERSION ? `version ${SCHEMA_VERSION}` : `versions ${oldest} to ${SCHEMA_VERSION}`;
}

/**
 * The steps that bring `raw` to `SCHEMA_VERSION`, or null when it is already current or has no
 * numeric version for strict validation to report. A newer version, or an older one without a
 * migration, throws a `ProjectValidationError` that says what to do.
 */
export function planProjectMigration(
  raw: unknown,
  migrations: readonly ProjectMigration[] = PROJECT_MIGRATIONS,
): ProjectMigrationPlan | null {
  const version = projectSchemaVersion(raw);
  if (version === undefined || version === SCHEMA_VERSION) return null;
  assertMigrationChain(migrations);
  if (Number.isInteger(version) && version > SCHEMA_VERSION) {
    throw new ProjectValidationError(
      `Project schema version ${version} is newer than this build supports (version ${SCHEMA_VERSION}). `
      + "Update the Screenshot Studio CLI to open it: npm install --global @screenshot-studio/cli@latest, "
      + "or brew upgrade screenshot-studio.",
      "",
    );
  }
  const start = migrations.findIndex((migration) => migration.from === version);
  if (start === -1) {
    throw new ProjectValidationError(
      `Unsupported project schema version ${version}. This build reads ${readableVersions(migrations)} `
      + `and has no migration from version ${version}.`,
      "",
    );
  }
  return {
    fromVersion: version,
    toVersion: SCHEMA_VERSION,
    steps: migrations.slice(start).map((migration) => ({
      from: migration.from,
      to: migration.from + 1,
      description: migration.description,
    })),
  };
}

/**
 * Runs the planned steps on a copy of `raw`, so the caller's value is never changed. Returns `raw`
 * itself when no step applies. The result is not validated yet.
 */
export function migrateProjectData(
  raw: unknown,
  migrations: readonly ProjectMigration[] = PROJECT_MIGRATIONS,
): { data: unknown; plan: ProjectMigrationPlan | null } {
  const plan = planProjectMigration(raw, migrations);
  if (!plan) return { data: raw, plan: null };
  let data = structuredClone(raw) as ProjectJsonObject;
  for (const migration of migrations.filter((step) => step.from >= plan.fromVersion)) {
    data = migration.migrate(data);
    const written = projectSchemaVersion(data);
    if (written !== migration.from + 1) {
      throw new Error(
        `Project migration from version ${migration.from} wrote schema version ${written ?? "none"} `
        + `instead of ${migration.from + 1}`,
      );
    }
  }
  return { data, plan };
}

/** Migrates `raw` in memory and strictly validates the result; nothing is written. */
export function migrateProject(
  raw: unknown,
  migrations: readonly ProjectMigration[] = PROJECT_MIGRATIONS,
): { project: Project; plan: ProjectMigrationPlan | null } {
  const { data, plan } = migrateProjectData(raw, migrations);
  return {
    project: validateProjectData(data, plan ? "Migrated project is invalid" : "Invalid project JSON"),
    plan,
  };
}
