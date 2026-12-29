#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dispatchCommand, isInfoFlag } from "./command-dispatch.js";
import { startUpdateCheck } from "./update-check.js";

/**
 * `screenshots` CLI — project setup, export, deterministic asset processing, and the shipped
 * screen/locale/font/theme/canvas management surface.
 * `export` delegates all pixel rendering to the served web renderer (decision A), so its output
 * stays identical to UI export by construction.
 */

const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packagedStoreSpecs = join(packageRoot, "runtime", "store-specs.json");
const sourceStoreSpecs = resolve(packageRoot, "../../store-specs.json");
const DEFAULT_STORE_SPECS = existsSync(packagedStoreSpecs) ? packagedStoreSpecs : sourceStoreSpecs;

export { positionalArgs } from "./command-dispatch.js";
export {
  resolveDevOptions,
  resolveImportOptions,
  type DevOptions,
  type ImportOptions,
} from "./dev-command.js";
export {
  resolveExportMode,
  singleExportFilename,
  singleExportTargetId,
  type ExportMode,
} from "./export-command.js";

const invokedPath = process.argv[1];
const invokedDirectly = invokedPath
  ? realpathSync(invokedPath) === realpathSync(fileURLToPath(import.meta.url))
  : false;

/** Runs the command in `process.argv`; the source-checkout launcher calls it after registering tsx. */
export function runCli(): void {
  const [command, ...argv] = process.argv.slice(2);
  // `schema | head` closing the pipe early is not a failure. Other commands keep their exit codes,
  // which CI reads (check: 1 blockers, 2 could not run).
  if (command === "schema") {
    process.stdout.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") throw error;
      process.exit(0);
    });
  }
  const updateNotice = isInfoFlag(command) ? undefined : startUpdateCheck();
  dispatchCommand(command, argv, { storeSpecsPath: DEFAULT_STORE_SPECS })
    .then(async () => {
      const notice = await updateNotice;
      if (notice) console.error(notice);
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      // check and translate exit 1 for findings (blockers, fit errors), so a run that could not
      // complete needs its own code for CI and agents.
      process.exit(command === "check" || command === "translate" ? 2 : 1);
    });
}

if (invokedDirectly) runCli();
