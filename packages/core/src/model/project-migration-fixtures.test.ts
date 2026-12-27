// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pastVersionProject, TEST_PROJECT_MIGRATIONS } from "@screenshot-studio/core/test-support";
import {
  migrateProject,
  PROJECT_MIGRATIONS,
  projectSchemaVersion,
  SCHEMA_VERSION,
  type ProjectMigration,
} from "./index.js";
import { validProject } from "./schema-test-fixtures.js";

const fixturesRoot = fileURLToPath(new URL("../../../../fixtures/migrations/", import.meta.url));

/** `fixtures/migrations/v<version>.json`, one project per past schema version. */
async function readMigrationFixtures(directory: string): Promise<Map<number, unknown>> {
  let names: string[];
  try {
    names = await readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
  const fixtures = new Map<number, unknown>();
  for (const name of names) {
    const match = /^v(\d+)\.json$/.exec(name);
    if (!match) throw new Error(`fixtures/migrations/${name} is not named v<version>.json`);
    fixtures.set(Number(match[1]), JSON.parse(await readFile(join(directory, name), "utf8")));
  }
  return fixtures;
}

function migrationFixtureProblems(
  migrations: readonly ProjectMigration[],
  fixtures: ReadonlyMap<number, unknown>,
): string[] {
  const problems: string[] = [];
  for (const migration of migrations) {
    if (!fixtures.has(migration.from)) {
      problems.push(`migration from version ${migration.from} has no fixtures/migrations/v${migration.from}.json`);
    }
  }
  for (const [version, raw] of fixtures) {
    const name = `fixtures/migrations/v${version}.json`;
    if (!migrations.some((migration) => migration.from === version)) {
      problems.push(`${name} has no migration from version ${version}`);
      continue;
    }
    if (projectSchemaVersion(raw) !== version) {
      problems.push(`${name} declares schema version ${String(projectSchemaVersion(raw))}`);
      continue;
    }
    try {
      migrateProject(raw, migrations);
    } catch (error) {
      problems.push(`${name} does not migrate to a valid project: ${(error as Error).message}`);
    }
  }
  return problems;
}

describe("past-version project fixtures", () => {
  it("cover every production migration step and each migrates to a valid current project", async () => {
    expect(migrationFixtureProblems(PROJECT_MIGRATIONS, await readMigrationFixtures(fixturesRoot))).toEqual([]);
  });

  it("are enforced: a step needs its fixture, and a fixture needs its step", () => {
    const past = pastVersionProject(validProject());
    const version = SCHEMA_VERSION - 1;

    expect(migrationFixtureProblems(TEST_PROJECT_MIGRATIONS, new Map([[version, past]]))).toEqual([]);
    expect(migrationFixtureProblems(TEST_PROJECT_MIGRATIONS, new Map())).toEqual([
      `migration from version ${version} has no fixtures/migrations/v${version}.json`,
    ]);
    expect(migrationFixtureProblems([], new Map([[version, past]]))).toEqual([
      `fixtures/migrations/v${version}.json has no migration from version ${version}`,
    ]);
  });

  it("are enforced: a fixture declares its own version and migrates to a valid project", () => {
    const version = SCHEMA_VERSION - 1;
    const mislabelled = validProject();
    const broken = pastVersionProject(validProject());
    delete (broken.meta as Record<string, unknown>).title;

    expect(migrationFixtureProblems(TEST_PROJECT_MIGRATIONS, new Map([[version, mislabelled]]))).toEqual([
      `fixtures/migrations/v${version}.json declares schema version ${SCHEMA_VERSION}`,
    ]);
    expect(migrationFixtureProblems(TEST_PROJECT_MIGRATIONS, new Map([[version, broken]]))[0]).toMatch(
      /does not migrate to a valid project: Migrated project is invalid/,
    );
  });
});
