// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { formatProjectDataChanges, SCHEMA_VERSION, type ProjectMigration } from "@screenshot-studio/core/model";
import { rejectExtraArguments } from "./command-flags.js";
import { migrateProjectFile, type ProjectMigrationResult } from "./project-migration-service.js";

export const MIGRATE_USAGE = [
  "Usage: screenshots migrate [--project <path>] [--dry-run]",
  "",
  "Rewrites a project saved with an older schema version in the current version, under the same lock",
  "as every other project write, and prints each step and each changed field. --dry-run prints the",
  "same report and writes nothing. A project already at the current version is left as it is.",
].join("\n");

function report(result: ProjectMigrationResult, dryRun: boolean): string {
  const { plan } = result;
  if (!plan) return `${result.projectPath} is already at schema version ${SCHEMA_VERSION}; nothing to migrate.`;
  const headline = dryRun
    ? `Dry run: ${result.projectPath} would move from schema version ${plan.fromVersion} to ${plan.toVersion}. Nothing was written.`
    : `Migrated ${result.projectPath} from schema version ${plan.fromVersion} to ${plan.toVersion}.`;
  return [
    headline,
    "Steps:",
    ...plan.steps.map((step) => `  ${step.from} -> ${step.to}: ${step.description}`),
    "Changes:",
    ...formatProjectDataChanges(result.changes).map((line) => `  ${line}`),
  ].join("\n");
}

export async function runMigrateCommand(
  projectPath: string,
  args: string[],
  flags: Record<string, string>,
  dependencies: { migrations?: readonly ProjectMigration[] } = {},
): Promise<string> {
  rejectExtraArguments(args, 0);
  const dryRun = flags["dry-run"] === "true";
  const result = await migrateProjectFile(projectPath, { dryRun, migrations: dependencies.migrations });
  return report(result, dryRun);
}
