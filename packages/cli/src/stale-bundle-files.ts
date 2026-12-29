// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { SCREEN_DEVICES_BY_PLATFORM } from "@screenshot-studio/core/model";

const PLACEMENTS = new Set(Object.entries(SCREEN_DEVICES_BY_PLATFORM)
  .flatMap(([platform, devices]) => devices.map((device) => `${platform}/${device}`)));
/** One test per folder level `bundleRelativePath` generates, on the path below the export folder. */
const FOLDER_LEVELS: ReadonlyArray<(path: string) => boolean> = [
  (path) => Object.hasOwn(SCREEN_DEVICES_BY_PLATFORM, path),
  (path) => PLACEMENTS.has(path),
  (path) => /\/locale-[a-z0-9_~-]+$/.test(path),
  (path) => /\/size-[a-z0-9._~-]+$/.test(path),
];
const GENERATED_FILE = /\/size-([a-z0-9._~-]+)\/\d{2,}-[a-z0-9-]+-\1\.png$/;
const MAX_LISTED = 20;

/** Links are neither files nor directories here, and an unreadable folder counts as empty: this only feeds a warning. */
async function listEntries(outDir: string, folder: string, type: "isFile" | "isDirectory"): Promise<string[]> {
  const entries = await readdir(join(outDir, folder), { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry[type]()).map(({ name }) => (folder ? `${folder}/${name}` : name));
}

/**
 * A warning naming the generated PNGs in `outDir` that a complete default bundle did not write, or
 * undefined when there are none. It deletes nothing, because the folder can also hold another layout's export.
 */
export async function staleBundleWarning(outDir: string, written: readonly string[]): Promise<string | undefined> {
  const current = new Set(written);
  let folders = [""];
  for (const isGenerated of FOLDER_LEVELS) {
    folders = (await Promise.all(folders.map((folder) => listEntries(outDir, folder, "isDirectory")))).flat().filter(isGenerated);
  }
  const stale = (await Promise.all(folders.map((folder) => listEntries(outDir, folder, "isFile")))).flat()
    .filter((path) => GENERATED_FILE.test(path) && !current.has(path))
    .sort();
  if (stale.length === 0) return undefined;
  return [
    `Warning: ${outDir} has ${stale.length} generated PNG${stale.length === 1 ? "" : "s"} this export did not write; delete them if you no longer need them:`,
    ...stale.slice(0, MAX_LISTED).map((path) => `  ${path}`),
    ...(stale.length > MAX_LISTED ? [`  and ${stale.length - MAX_LISTED} more`] : []),
  ].join("\n");
}
