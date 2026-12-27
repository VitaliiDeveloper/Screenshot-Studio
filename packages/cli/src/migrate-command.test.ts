// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "@screenshot-studio/core/model";
import {
  DURABLE_SCENARIO_TIMEOUT_MS,
  makeTempRoot,
  pastVersionProject,
  removeTempRoots,
  TEST_PROJECT_MIGRATIONS,
} from "@screenshot-studio/core/test-support";
import { dispatchCommand } from "./command-dispatch.js";
import { MIGRATE_USAGE, runMigrateCommand } from "./migrate-command.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await removeTempRoots();
});

const current = {
  meta: { name: "Shop", schemaVersion: SCHEMA_VERSION },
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
  const path = join(await makeTempRoot("migrate-command-"), "app-store-screenshots.json");
  const bytes = `${JSON.stringify(document, null, 2)}\n`;
  await writeFile(path, bytes);
  return { path, bytes };
}

const migrations = { migrations: TEST_PROJECT_MIGRATIONS };
const from = SCHEMA_VERSION - 1;

describe("screenshots migrate", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("prints the steps and the field diff on a dry run and writes nothing", async () => {
    const { path, bytes } = await projectFile(pastVersionProject(current));

    const output = await runMigrateCommand(path, [], { "dry-run": "true" }, migrations);

    expect(output).toBe([
      `Dry run: ${path} would move from schema version ${from} to ${SCHEMA_VERSION}. Nothing was written.`,
      "Steps:",
      `  ${from} -> ${SCHEMA_VERSION}: Rename meta.title to meta.name`,
      "Changes:",
      `  ~ meta.schemaVersion: ${from} -> ${SCHEMA_VERSION}`,
      '  - meta.title: "Shop"',
      '  + meta.name: "Shop"',
      // Strict validation fills defaults, and the migrated file is written with them.
      '  + layouts[0].screens[0].direction: "ltr"',
      "  + fonts: []",
    ].join("\n"));
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("migrates the file and prints what it changed, then has nothing left to do", async () => {
    const { path } = await projectFile(pastVersionProject(current));

    const output = await runMigrateCommand(path, [], {}, migrations);

    expect(output.split("\n")[0]).toBe(`Migrated ${path} from schema version ${from} to ${SCHEMA_VERSION}.`);
    expect(output).toContain("  + fonts: []");
    expect(JSON.parse(await readFile(path, "utf8")).meta).toEqual({ name: "Shop", schemaVersion: SCHEMA_VERSION });
    await expect(runMigrateCommand(path, [], {}, migrations))
      .resolves.toBe(`${path} is already at schema version ${SCHEMA_VERSION}; nothing to migrate.`);
  });

  it("refuses a positional argument", async () => {
    await expect(runMigrateCommand("unused.json", ["extra"], {})).rejects.toThrow('Unexpected argument "extra"');
  });

  it("is routed with --project and --dry-run, and prints its usage for --help", async () => {
    const { path, bytes } = await projectFile(current);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await dispatchCommand("migrate", ["--project", path, "--dry-run"], { storeSpecsPath: "/does/not/exist.json" });
    await dispatchCommand("migrate", ["--help"], { storeSpecsPath: "/does/not/exist.json" });

    expect(log.mock.calls.map(([line]) => line)).toEqual([
      `${path} is already at schema version ${SCHEMA_VERSION}; nothing to migrate.`,
      MIGRATE_USAGE,
    ]);
    expect(await readFile(path, "utf8")).toBe(bytes);
  });

  it("refuses a newer project with advice to update the CLI", async () => {
    const { path } = await projectFile({ ...current, meta: { name: "Shop", schemaVersion: SCHEMA_VERSION + 1 } });

    await expect(dispatchCommand("migrate", ["--project", path], { storeSpecsPath: "/does/not/exist.json" }))
      .rejects.toThrow("npm install --global @screenshot-studio/cli@latest");
  });
});
