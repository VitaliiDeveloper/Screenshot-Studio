// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { readImageSource } from "./asset-commands.js";
import { composeContactSheet } from "./contact-sheet.js";
import { publishFileSafely } from "./safe-file-publisher.js";

export const SHEET_USAGE = "Usage: screenshots sheet <image>... [--name <name>] (writes one downscaled image of them all to export/contact-sheets/<name>.png, default \"sheet\"; relative paths resolve from the current directory)";
export const CONTACT_SHEET_FOLDER = "contact-sheets";
const MAX_IMAGES = 40;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The legend that maps each tile, in reading order, back to what it shows. */
export function contactSheetLegend(path: string, width: number, height: number, labels: readonly string[]): string {
  return [
    `Contact sheet ${path} (${width}x${height}), left to right, top to bottom:`,
    ...labels.map((label, index) => `  ${index + 1} ${label}`),
  ].join("\n");
}

export async function runSheetCommand(projectPath: string, args: readonly string[], flags: Record<string, string>): Promise<string> {
  if (args.length === 0) throw new Error(SHEET_USAGE);
  if (args.length > MAX_IMAGES) throw new Error(`A contact sheet takes at most ${MAX_IMAGES} images`);
  const name = flags.name ?? "sheet";
  if (!NAME.test(name)) throw new Error("--name takes lowercase letters, digits, and hyphens");
  if (!statSync(projectPath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`No project at ${projectPath}: the sheet is written to the project's export/ folder`);
  }
  const images = await Promise.all(args.map((arg) => readImageSource(resolve(arg))));
  const sheet = await composeContactSheet(images).catch((error: unknown) => {
    throw new Error(`Could not read one of these as an image: ${args.join(", ")}`, { cause: error });
  });
  const { path } = await publishFileSafely({
    root: join(dirname(projectPath), "export"),
    relativePath: `${CONTACT_SHEET_FOLDER}/${name}.png`,
    bytes: sheet.png,
    replace: true,
  });
  return contactSheetLegend(path, sheet.width, sheet.height, args);
}
