// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { resolve } from "node:path";
import { rejectExtraArguments, rejectFlagsOutsideSubcommand } from "./command-flags.js";
import {
  assertExchangeTarget,
  exchangeFormatOf,
  layoutLocalesSplit,
  publishExchangeFile,
  requestedLocales,
} from "./copy-commands.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectFile } from "./project-io.js";
import { serializeTranslationFile } from "./translate-file.js";
import { formatImportReport, runTranslateImport, type TranslateCommandDependencies } from "./translate-import.js";
import { buildLocaleStatus, buildTranslationFile, type LocaleStatus } from "./translate-job.js";

/**
 * `screenshots translate`: a one-locale translation job on top of the `copy` exchange. Export lists
 * the text layers a target locale still has to translate, with the layout facts a translator needs
 * to fit the box; import writes through `applyCopyTable` (the same path as `copy import` and
 * `element set`) and then reports fit problems. No provider, network, or key is involved: whoever
 * fills the file (a person, a translation service, or an agent) works offline.
 *
 * Modules: `translate-file` (exchange format), `translate-job` (status and export rows),
 * `translate-import` (import and its report), `translate-fit` (fit analysis), and
 * `translate-text-measure` (the `--render` measurement).
 */

export { createTextMeasure } from "./translate-text-measure.js";
export type { TranslateCommandDependencies } from "./translate-import.js";

export const TRANSLATE_USAGE = [
  "Usage: screenshots translate <command>",
  "  status [--locale <code>[,<code>...]] [--layout <id>] [--json]",
  "  export --locale <code> --out <file.csv|file.json> [--all] [--layout <id>] [--force] [--json]",
  "  import <file.csv|file.json> [--dry-run] [--render] [--strict] [--force] [--layout <id>] [--json]",
].join("\n");

export interface TranslateCommandResult {
  output: string;
  exitCode: 0 | 1;
}

function formatStatus(statuses: LocaleStatus[]): string {
  if (statuses.length === 0) return "No target locales; add one with screenshots locale add <code> --from <base>";
  return statuses.map((status) => {
    const extra = [
      ...(status.unmatched.length > 0 ? [`${status.unmatched.length} unmatched`] : []),
      ...(status.locked.length > 0 ? [`${status.locked.length} locked`] : []),
    ];
    return `${status.locale}: ${status.translated}/${status.total} translated, ${status.untranslated} untranslated${extra.length > 0 ? `, ${extra.join(", ")}` : ""}`;
  }).join("\n");
}

async function runStatus(projectPath: string, flags: Record<string, string>, json: boolean): Promise<string> {
  const layout = resolveMutationLayout(await loadProjectFile(projectPath), flags.layout);
  const statuses = buildLocaleStatus(layout, requestedLocales(flags.locale));
  return json ? JSON.stringify({ layout: layout.id, base: layoutLocalesSplit(layout).base, locales: statuses }) : formatStatus(statuses);
}

async function runExport(projectPath: string, flags: Record<string, string>, json: boolean): Promise<string> {
  const locales = requestedLocales(flags.locale) ?? [];
  if (locales.length !== 1) throw new Error("translate export requires one --locale <code>; run it once per locale");
  if (!flags.out) throw new Error("translate export requires --out <file.csv|file.json>");
  const out = resolve(flags.out);
  const format = exchangeFormatOf(out, "Translation");
  await assertExchangeTarget(projectPath, out, flags.force === "true");
  const layout = resolveMutationLayout(await loadProjectFile(projectPath), flags.layout);
  const translation = buildTranslationFile(layout, locales[0]!, flags.all === "true");
  const published = await publishExchangeFile(out, serializeTranslationFile(translation, format));
  const rows = translation.rows.length;
  return json
    ? JSON.stringify({ file: published, layout: layout.id, base: translation.base, locale: translation.locale, rows })
    : `Exported ${rows} ${flags.all === "true" ? "" : "untranslated "}text ${rows === 1 ? "layer" : "layers"} for ${translation.locale} to ${published}`;
}

export async function runTranslateCommand(
  projectPath: string,
  args: string[],
  flags: Record<string, string>,
  dependencies: TranslateCommandDependencies = {},
): Promise<TranslateCommandResult> {
  const [subcommand, file] = args;
  rejectFlagsOutsideSubcommand("translate", subcommand, flags, {
    locale: ["status", "export"],
    out: ["export"],
    all: ["export"],
    "dry-run": ["import"],
    render: ["import"],
    strict: ["import"],
    force: ["export", "import"],
  });
  const json = flags.json === "true";
  switch (subcommand) {
    case "status":
      rejectExtraArguments(args, 1);
      return { output: await runStatus(projectPath, flags, json), exitCode: 0 };
    case "export":
      rejectExtraArguments(args, 1);
      return { output: await runExport(projectPath, flags, json), exitCode: 0 };
    case "import": {
      if (!file) throw new Error(TRANSLATE_USAGE);
      rejectExtraArguments(args, 2);
      const report = await runTranslateImport(projectPath, resolve(file), flags, dependencies);
      return { output: json ? JSON.stringify(report) : formatImportReport(report), exitCode: report.ok ? 0 : 1 };
    }
    default:
      throw new Error(TRANSLATE_USAGE);
  }
}
