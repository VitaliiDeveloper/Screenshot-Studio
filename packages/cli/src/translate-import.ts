// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { getLayout, type Project } from "@screenshot-studio/core/model";
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import type { CheckReport } from "./check-command.js";
import { applyCopyTable, exchangeFormatOf, layoutLocalesSplit, type CopyImportReport } from "./copy-commands.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectFile, updateProjectFile } from "./project-io.js";
import { fitTargets, measuredFitIssues, notMeasured, staticFitIssues, type FitIssue } from "./translate-fit.js";
import { parseTranslationFile, translationCopyTable } from "./translate-file.js";
import { assertTargetLocale } from "./translate-job.js";
import type { MeasureLayoutText } from "./translate-text-measure.js";

/**
 * `translate import`: writes a one-locale job through `applyCopyTable` (the same path as
 * `copy import` and `element set`), then reports the fit of every layer that now holds a
 * translation from the file.
 */

export interface TranslateImportReport extends CopyImportReport {
  dryRun: boolean;
  layout: string;
  locale: string;
  measured: boolean;
  fit: FitIssue[];
  /** Measured overflows in this locale on layers this file did not translate. */
  otherOverflows: number;
  ok: boolean;
}

export interface TranslateCommandDependencies {
  /** Required for `import --render`; the CLI builds it with `createTextMeasure`. */
  measure?: MeasureLayoutText;
  /**
   * Readies the renderer for `measure`. `import --render` runs it before writing, so a missing or
   * broken browser fails the import (exit 2) while the project is still unchanged.
   */
  prepareMeasure?: () => Promise<void>;
  lockOptions?: ProjectLockOptions;
}

function importOk(report: Omit<TranslateImportReport, "ok">, strict: boolean): boolean {
  if (report.fit.some((issue) => issue.level === "error")) return false;
  return !strict || (report.skipped === 0 && report.fit.length === 0);
}

export async function runTranslateImport(
  projectPath: string,
  path: string,
  flags: Record<string, string>,
  dependencies: TranslateCommandDependencies,
): Promise<TranslateImportReport> {
  const dryRun = flags["dry-run"] === "true";
  const render = flags.render === "true";
  if (dryRun && render) throw new Error("--render measures the written project; run import without --dry-run, or check the dry run's static findings first");
  if (render && !dependencies.measure) throw new Error("--render is unavailable here: no renderer to measure text with");
  const file = parseTranslationFile(await readFile(path, "utf8"), exchangeFormatOf(path, "Translation"));
  const table = translationCopyTable(file);
  const force = flags.force === "true";
  // Exit 2 promises an unchanged project, so renderer setup must fail before the write, not after.
  if (render) await dependencies.prepareMeasure?.();
  const apply = (project: Project) => {
    const layout = resolveMutationLayout(project, flags.layout ?? file.layout);
    assertTargetLocale(layout, file.locale);
    const result = applyCopyTable(project, layout, table, force);
    return { project: result.project, value: { layoutId: layout.id, report: result.report } };
  };
  const { project, value } = dryRun
    ? apply(await loadProjectFile(projectPath))
    : await updateProjectFile(projectPath, apply, dependencies.lockOptions);
  const layout = getLayout(project, value.layoutId);
  const { base } = layoutLocalesSplit(layout);
  const targets = fitTargets(layout, base, file);
  const fit = staticFitIssues(targets);
  let measured = false;
  let otherOverflows = 0;
  if (render) {
    // The text is already written here: a measurement failure is a fit error (exit 1), never exit 2.
    let report: CheckReport | null = null;
    try {
      report = await dependencies.measure!(layout.id);
    } catch (error) {
      fit.unshift(notMeasured([error instanceof Error ? error.message : String(error)]));
    }
    if (report?.textMeasured) {
      measured = true;
      const result = measuredFitIssues(report, targets, file.locale);
      fit.unshift(...result.issues);
      otherOverflows = result.others;
    } else if (report) {
      fit.unshift(notMeasured(report.issues.filter((issue) => issue.level === "blocker").map((issue) => issue.message)));
    }
  }
  fit.sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning"));
  const partial = { ...value.report, dryRun, layout: layout.id, locale: file.locale, measured, fit, otherOverflows };
  return { ...partial, ok: importOk(partial, flags.strict === "true") };
}

export function formatImportReport(report: TranslateImportReport): string {
  const errors = report.fit.filter((issue) => issue.level === "error").length;
  const warnings = report.fit.length - errors;
  const counts = `${report.dryRun ? "Dry run (nothing written): would write" : "Written"} ${report.written}, skipped ${report.skipped}, unchanged ${report.unchanged}`;
  const fit = [
    ...(errors > 0 ? [`${errors} error${errors === 1 ? "" : "s"}`] : []),
    ...(warnings > 0 ? [`${warnings} warning${warnings === 1 ? "" : "s"}`] : []),
  ].join(", ") || "no issues";
  const measuredNote = report.measured ? "measured with the renderer" : "text overflow not measured; run with --render";
  return [
    ...report.warnings,
    ...report.fit.map((issue) => `${issue.level.padEnd(7)}  ${issue.kind}  ${issue.message}`),
    counts,
    `Fit [${report.locale}]: ${fit} (${measuredNote})`,
    ...(report.otherOverflows > 0
      ? [`${report.otherOverflows} other text ${report.otherOverflows === 1 ? "layer" : "layers"} in ${report.locale} also overflow; see screenshots check --render`]
      : []),
  ].join("\n");
}
