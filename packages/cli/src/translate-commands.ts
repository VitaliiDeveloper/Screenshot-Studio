// SPDX-License-Identifier: Apache-2.0
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import {
  elementLeaves,
  findElementLocation,
  getLayout,
  type DesignLayout,
  type Project,
  type Screen,
  type TextElement,
} from "@screenshot-studio/core/model";
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import { collectCheckReport, type CheckReport } from "./check-command.js";
import { rejectExtraArguments, rejectFlagsOutsideSubcommand } from "./command-flags.js";
import {
  applyCopyTable,
  assertExchangeTarget,
  counterpartText,
  layoutLocalesSplit,
  publishExchangeFile,
  type CopyImportReport,
  type CopyTable,
} from "./copy-commands.js";
import { formatCsv, parseCsv } from "./csv.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectFile, updateProjectFile } from "./project-io.js";
import { renderThroughEditor } from "./render-through-editor.js";

/**
 * `screenshots translate`: a one-locale translation job on top of the `copy` exchange. Export lists
 * the text layers a target locale still has to translate, with the layout facts a translator needs
 * to fit the box; import writes through `applyCopyTable` (the same path as `copy import` and
 * `element set`) and then reports fit problems. No provider, network, or key is involved: whoever
 * fills the file (a person, a translation service, or an agent) works offline.
 */

export const TRANSLATE_USAGE = [
  "Usage: screenshots translate <command>",
  "  status [--locale <code>[,<code>...]] [--layout <id>] [--json]",
  "  export --locale <code> --out <file.csv|file.json> [--all] [--layout <id>] [--force] [--json]",
  "  import <file.csv|file.json> [--dry-run] [--render] [--strict] [--force] [--layout <id>] [--json]",
].join("\n");

export const TRANSLATION_FORMAT = "screenshot-studio-translation";
export const TRANSLATION_FORMAT_VERSION = 1;

/**
 * A translation longer than this many times its source (rounded up, and at least
 * `LENGTH_SLACK` graphemes more) is reported as a fit risk. It is a review prompt, not a
 * measurement: only `--render` measures glyphs, with the renderer the export uses.
 */
export const LENGTH_GROWTH = 1.3;
export const LENGTH_SLACK = 4;

export type TranslationStatus = "untranslated" | "translated" | "unmatched" | "locked";

/** Layout facts of the target layer, so a translation can be written to fit without rendering. */
export interface TranslationContext {
  /** The target-locale layer the translation is written to, for `element text`, `element set`, and fit messages. */
  targetScreen: string;
  targetElement: string;
  screenName: string;
  /** 1-based position of the screen in its size row of the base locale. */
  slide: number;
  /** `platform/device`, plus `@<store size id>` for an exact-size variant. */
  size: string;
  elementName: string | null;
  role: string | null;
  boxWidth: number;
  boxHeight: number;
  fontSize: number;
  lineHeight: number;
  /** Lines the box holds at its font size and line height; the renderer drops any further line. */
  maxLines: number;
  /** Hard line breaks in the source plus one. */
  sourceLines: number;
  /** Source length in user-perceived characters (grapheme clusters). */
  sourceLength: number;
  /** Advisory length budget; longer translations are reported as a fit risk on import. */
  lengthHint: number;
}

export interface TranslationRow {
  screen: string;
  element: string;
  source: string;
  translation: string;
  status?: TranslationStatus;
  context?: TranslationContext;
}

export interface TranslationFile {
  format: typeof TRANSLATION_FORMAT;
  version: typeof TRANSLATION_FORMAT_VERSION;
  layout?: string;
  base?: string;
  locale: string;
  direction?: string;
  rows: TranslationRow[];
}

export type FitIssueKind = "line-limit" | "text-overflow" | "length-risk" | "whitespace" | "not-measured";

export interface FitIssue {
  kind: FitIssueKind;
  level: "error" | "warning";
  message: string;
  /** Base-locale row key, as in the translation file. */
  screen: string | null;
  element: string | null;
  /** The target-locale layer the translation was written to. */
  targetScreen: string | null;
  targetElement: string | null;
}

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

export interface LocaleStatus {
  locale: string;
  total: number;
  translated: number;
  untranslated: number;
  unmatched: string[];
  locked: string[];
}

/** Measures text with the shared renderer and returns the `check --render` report for one layout. */
export type MeasureLayoutText = (layoutId: string) => Promise<CheckReport>;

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

export interface TranslateCommandResult {
  output: string;
  exitCode: 0 | 1;
}

const FIXED_COLUMNS = ["screen", "element", "source"] as const;
/** CSV context columns, in order, after the translation column. Import ignores their values. */
const CONTEXT_COLUMNS = [
  "status", "target_screen", "target_element", "screen_name", "slide", "size", "element_name", "role", "box_width", "box_height",
  "font_size", "line_height", "max_lines", "source_lines", "source_length", "length_hint",
] as const;

/** Spreadsheets need it to read a UTF-8 CSV as UTF-8; `copy export` writes one too. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** User-perceived characters, so emoji, combining marks, and Indic clusters count once. */
export function graphemeLength(text: string): number {
  let count = 0;
  for (const _ of segmenter.segment(text)) count += 1;
  return count;
}

/** Lines the text has before wrapping: every CRLF, CR, or LF ends one. */
export function explicitLines(text: string): number {
  return text.split(/\r\n|\r|\n/).length;
}

/**
 * Lines a text box holds: the renderer keeps a line only while it fits inside the box height, so a
 * box shorter than one line holds none and always overflows. Rounds away float noise first.
 */
export function boxLineCapacity(element: Pick<TextElement, "height" | "size" | "lineHeight">): number {
  return Math.floor(Number((element.height / (element.size * element.lineHeight)).toFixed(6)));
}

export function lengthHint(sourceLength: number): number {
  return Math.max(Math.ceil(sourceLength * LENGTH_GROWTH), sourceLength + LENGTH_SLACK);
}

function formatOf(file: string): "csv" | "json" {
  const extension = extname(file).toLowerCase();
  if (extension === ".csv") return "csv";
  if (extension === ".json") return "json";
  throw new Error(`Translation file must end in .csv or .json: ${file}`);
}

function sizeLabel(screen: Screen): string {
  return `${screen.platform}/${screen.device}${screen.storeTargetId === undefined ? "" : `@${screen.storeTargetId}`}`;
}

function slideNumber(layout: DesignLayout, screen: Screen): number {
  return layout.screens.filter((candidate) => candidate.locale === screen.locale
    && candidate.platform === screen.platform
    && candidate.device === screen.device
    && candidate.storeTargetId === screen.storeTargetId).indexOf(screen) + 1;
}

interface ClassifiedRow {
  screen: Screen;
  leaf: TextElement;
  status: TranslationStatus;
  target?: { screen: Screen; element: TextElement };
}

/**
 * Every non-empty base-locale text layer with its state in `locale`. A cloned locale starts with
 * the source text, so a target equal to its source (or empty) counts as untranslated; a string
 * that should stay identical, such as a brand name, therefore stays listed.
 */
function classifyRows(layout: DesignLayout, base: string, locale: string): ClassifiedRow[] {
  return layout.screens.filter((screen) => screen.locale === base).flatMap((screen) =>
    screen.elements.flatMap(elementLeaves).flatMap((leaf): ClassifiedRow[] => {
      if (leaf.type !== "text" || leaf.content.trim() === "") return [];
      const target = counterpartText(layout, screen, leaf.id, locale);
      if (!target) return [{ screen, leaf, status: "unmatched" }];
      const pair = { screen: target.screen, element: target.element };
      if (target.locked) return [{ screen, leaf, status: "locked", target: pair }];
      const content = target.element.content;
      return [{ screen, leaf, status: content === "" || content === leaf.content ? "untranslated" : "translated", target: pair }];
    }));
}

function assertTargetLocale(layout: DesignLayout, locale: string): string {
  const { base, others } = layoutLocalesSplit(layout);
  if (locale === base) throw new Error(`"${locale}" is the base locale; translate into one of: ${others.join(", ") || "(none)"}`);
  if (!others.includes(locale)) {
    throw new Error(`Unknown locale "${locale}"; layout locales: ${[base, ...others].join(", ")}. Create it first with screenshots locale add ${locale} --from ${base}`);
  }
  return base;
}

function contextOf(layout: DesignLayout, row: ClassifiedRow & { target: NonNullable<ClassifiedRow["target"]> }): TranslationContext {
  const box = row.target.element;
  const sourceLength = graphemeLength(row.leaf.content);
  return {
    targetScreen: row.target.screen.id,
    targetElement: row.target.element.id,
    screenName: row.screen.name,
    slide: slideNumber(layout, row.screen),
    size: sizeLabel(row.screen),
    elementName: row.leaf.name ?? null,
    role: row.leaf.role ?? null,
    boxWidth: box.width,
    boxHeight: box.height,
    fontSize: box.size,
    lineHeight: box.lineHeight,
    maxLines: boxLineCapacity(box),
    sourceLines: explicitLines(row.leaf.content),
    sourceLength,
    lengthHint: lengthHint(sourceLength),
  };
}

export function buildLocaleStatus(layout: DesignLayout, requested?: readonly string[]): LocaleStatus[] {
  const { base, others } = layoutLocalesSplit(layout);
  const locales = requested && requested.length > 0 ? [...new Set(requested)] : others;
  for (const locale of locales) assertTargetLocale(layout, locale);
  return locales.map((locale) => {
    const rows = classifyRows(layout, base, locale);
    const keys = (status: TranslationStatus) => rows.filter((row) => row.status === status).map((row) => `${row.screen.id}/${row.leaf.id}`);
    return {
      locale,
      total: rows.length,
      translated: rows.filter((row) => row.status === "translated").length,
      untranslated: rows.filter((row) => row.status === "untranslated").length,
      unmatched: keys("unmatched"),
      locked: keys("locked"),
    };
  });
}

/**
 * The translation job for one locale: untranslated rows, or every writable row with `all`.
 * Unmatched and locked rows cannot be imported, so they stay out (`translate status` lists them).
 */
export function buildTranslationFile(layout: DesignLayout, locale: string, all = false): TranslationFile {
  const base = assertTargetLocale(layout, locale);
  const rows = classifyRows(layout, base, locale)
    .filter((row): row is ClassifiedRow & { target: NonNullable<ClassifiedRow["target"]> } =>
      row.status === "untranslated" || (all && row.status === "translated"))
    .map((row): TranslationRow => ({
      screen: row.screen.id,
      element: row.leaf.id,
      source: row.leaf.content,
      translation: row.status === "translated" ? row.target.element.content : "",
      status: row.status,
      context: contextOf(layout, row),
    }));
  const direction = layout.screens.find((screen) => screen.locale === locale)?.direction;
  return {
    format: TRANSLATION_FORMAT,
    version: TRANSLATION_FORMAT_VERSION,
    layout: layout.id,
    base,
    locale,
    ...(direction ? { direction } : {}),
    rows,
  };
}

export function serializeTranslationFile(file: TranslationFile, format: "csv" | "json"): string {
  if (format === "json") return `${JSON.stringify(file, null, 2)}\n`;
  const cell = (value: string | number | null | undefined) => value === null || value === undefined ? "" : String(value);
  return `${BYTE_ORDER_MARK}${formatCsv([
    [...FIXED_COLUMNS, file.locale, ...CONTEXT_COLUMNS],
    ...file.rows.map((row) => {
      const context = row.context;
      return [
        row.screen, row.element, row.source, row.translation, cell(row.status),
        cell(context?.targetScreen), cell(context?.targetElement), cell(context?.screenName), cell(context?.slide), cell(context?.size), cell(context?.elementName),
        cell(context?.role), cell(context?.boxWidth), cell(context?.boxHeight), cell(context?.fontSize),
        cell(context?.lineHeight), cell(context?.maxLines), cell(context?.sourceLines),
        cell(context?.sourceLength), cell(context?.lengthHint),
      ];
    }),
  ])}`;
}

function parseCsvTranslation(text: string): TranslationFile {
  const [header, ...records] = parseCsv(text);
  if (!header || FIXED_COLUMNS.some((column, index) => header[index] !== column) || header.length < 4) {
    throw new Error(`Translation CSV header must start with ${FIXED_COLUMNS.join(",")},<locale>`);
  }
  const locale = header[3]!;
  if (locale === "" || (CONTEXT_COLUMNS as readonly string[]).includes(locale) || (FIXED_COLUMNS as readonly string[]).includes(locale)) {
    throw new Error(`Translation CSV column 4 must be the target locale code, not "${locale}"`);
  }
  const extra = header.slice(4);
  const unknown = extra.filter((column) => !(CONTEXT_COLUMNS as readonly string[]).includes(column));
  if (unknown.length > 0) {
    throw new Error(`Translation CSV has unknown columns: ${unknown.join(", ")}. A translation file carries one locale; use screenshots copy import for a file with several locale columns`);
  }
  if (new Set(extra).size !== extra.length) throw new Error("Translation CSV repeats a column");
  return {
    format: TRANSLATION_FORMAT,
    version: TRANSLATION_FORMAT_VERSION,
    locale,
    rows: records.filter((record) => record.some((cell) => cell !== "")).map((record, index) => {
      if (record.length !== header.length) {
        throw new Error(`Translation CSV row ${index + 2} has ${record.length} columns; expected ${header.length}`);
      }
      const [screen, element, source, translation] = record as [string, string, string, string];
      return { screen, element, source, translation };
    }),
  };
}

function parseJsonTranslation(text: string): TranslationFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);
  } catch {
    throw new Error("Translation file is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Translation JSON must be an object");
  const { format, version, layout, base, locale, rows } = parsed as Record<string, unknown>;
  if (format !== undefined && format !== TRANSLATION_FORMAT) {
    throw new Error(`Translation JSON "format" must be "${TRANSLATION_FORMAT}"`);
  }
  if (version !== undefined && version !== TRANSLATION_FORMAT_VERSION) {
    throw new Error(`Unsupported translation file version ${JSON.stringify(version)}; this CLI reads version ${TRANSLATION_FORMAT_VERSION}`);
  }
  if (typeof locale !== "string" || locale === "" || !Array.isArray(rows)) {
    throw new Error('Translation JSON needs "locale" (string) and "rows" (array); use screenshots copy import for a copy export file');
  }
  for (const [index, row] of rows.entries()) {
    const { screen, element, source, translation } = (row ?? {}) as Record<string, unknown>;
    if (![screen, element, source, translation].every((value) => typeof value === "string")) {
      throw new Error(`Translation JSON row ${index + 1} needs string "screen", "element", "source", and "translation"`);
    }
  }
  return {
    format: TRANSLATION_FORMAT,
    version: TRANSLATION_FORMAT_VERSION,
    ...(typeof layout === "string" ? { layout } : {}),
    ...(typeof base === "string" ? { base } : {}),
    locale,
    rows: (rows as Record<string, string>[]).map(({ screen, element, source, translation }) => ({
      screen: screen!, element: element!, source: source!, translation: translation!,
    })),
  };
}

export function parseTranslationFile(text: string, format: "csv" | "json"): TranslationFile {
  return format === "json" ? parseJsonTranslation(text) : parseCsvTranslation(text);
}

/** A translation file as a one-locale copy table, so import shares every `copy import` rule. */
export function translationCopyTable(file: TranslationFile): CopyTable {
  return {
    ...(file.layout === undefined ? {} : { layout: file.layout }),
    ...(file.base === undefined ? {} : { base: file.base }),
    locales: [file.locale],
    rows: file.rows.map((row) => ({ screen: row.screen, element: row.element, source: row.source, text: { [file.locale]: row.translation } })),
  };
}

interface FitTarget {
  row: TranslationRow;
  screen: Screen;
  element: TextElement;
}

/** The target layers that now hold this file's translations, written now or already equal. */
function fitTargets(layout: DesignLayout, base: string, file: TranslationFile): FitTarget[] {
  return file.rows.flatMap((row): FitTarget[] => {
    if (row.translation === "") return [];
    const screen = layout.screens.find((candidate) => candidate.id === row.screen && candidate.locale === base);
    const leaf = screen && findElementLocation(screen, row.element)?.element;
    if (!screen || leaf?.type !== "text") return [];
    const target = counterpartText(layout, screen, row.element, file.locale);
    return target && target.element.content === row.translation ? [{ row, screen: target.screen, element: target.element }] : [];
  });
}

function fixHint(target: FitTarget): string {
  return `shorten it, or resize the layer: screenshots element set ${target.screen.id} ${target.element.id} --json '{"size":<smaller>}' (or a larger "height"/"width")`;
}

function staticFitIssues(targets: FitTarget[]): FitIssue[] {
  return targets.flatMap(({ row, screen, element }): FitIssue[] => {
    const where = { screen: row.screen, element: row.element, targetScreen: screen.id, targetElement: element.id };
    const label = `${screen.id}/${element.id}`;
    const issues: FitIssue[] = [];
    const capacity = boxLineCapacity(element);
    const lines = explicitLines(row.translation);
    if (lines > capacity) {
      issues.push({
        ...where,
        kind: "line-limit",
        level: "error",
        message: `${label}: ${lines} ${lines === 1 ? "line" : "lines"} but the box holds ${capacity}; the renderer drops the rest. Fix: ${fixHint({ row, screen, element })}`,
      });
    }
    const length = graphemeLength(row.translation);
    const hint = lengthHint(graphemeLength(row.source));
    if (length > hint) {
      issues.push({
        ...where,
        kind: "length-risk",
        level: "warning",
        message: `${label}: ${length} characters against a hint of ${hint} (source ${graphemeLength(row.source)}); verify the fit with --render`,
      });
    }
    if (row.translation !== row.translation.trim() && row.source === row.source.trim()) {
      issues.push({
        ...where,
        kind: "whitespace",
        level: "warning",
        message: `${label}: leading or trailing whitespace the source does not have; it renders as space or an extra line`,
      });
    }
    return issues;
  });
}

function measuredFitIssues(report: CheckReport, targets: FitTarget[], locale: string): { issues: FitIssue[]; others: number } {
  const byLayer = new Map(targets.map((target) => [`${target.screen.id}/${target.element.id}`, target]));
  const overflows = report.issues.filter((issue) => issue.kind === "text-overflow" && issue.locale === locale);
  const issues: FitIssue[] = [];
  let others = 0;
  for (const overflow of overflows) {
    const target = byLayer.get(`${overflow.screenId}/${overflow.elementId}`);
    if (!target) {
      others += 1;
      continue;
    }
    issues.push({
      kind: "text-overflow",
      level: "error",
      message: `${target.screen.id}/${target.element.id}: text overflows its layer box when rendered. Fix: ${fixHint(target)}`,
      screen: target.row.screen,
      element: target.row.element,
      targetScreen: target.screen.id,
      targetElement: target.element.id,
    });
  }
  return { issues, others };
}

function notMeasured(reasons: string[]): FitIssue {
  return {
    kind: "not-measured",
    level: "error",
    message: `Text overflow was not measured${reasons.length > 0 ? `: ${reasons.join("; ")}` : ""}. Fix the cause, then run screenshots check --render`,
    screen: null,
    element: null,
    targetScreen: null,
    targetElement: null,
  };
}

function importOk(report: Omit<TranslateImportReport, "ok">, strict: boolean): boolean {
  if (report.fit.some((issue) => issue.level === "error")) return false;
  return !strict || (report.skipped === 0 && report.fit.length === 0);
}

async function runImport(
  projectPath: string,
  path: string,
  flags: Record<string, string>,
  dependencies: TranslateCommandDependencies,
): Promise<TranslateImportReport> {
  const dryRun = flags["dry-run"] === "true";
  const render = flags.render === "true";
  if (dryRun && render) throw new Error("--render measures the written project; run import without --dry-run, or check the dry run's static findings first");
  if (render && !dependencies.measure) throw new Error("--render is unavailable here: no renderer to measure text with");
  const file = parseTranslationFile(await readFile(path, "utf8"), formatOf(path));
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

function formatImport(report: TranslateImportReport): string {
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

function requestedLocales(value: string | undefined): string[] | undefined {
  return value?.split(",").map((locale) => locale.trim()).filter(Boolean);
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
    case "status": {
      rejectExtraArguments(args, 1);
      const layout = resolveMutationLayout(await loadProjectFile(projectPath), flags.layout);
      const statuses = buildLocaleStatus(layout, requestedLocales(flags.locale));
      return {
        output: json ? JSON.stringify({ layout: layout.id, base: layoutLocalesSplit(layout).base, locales: statuses }) : formatStatus(statuses),
        exitCode: 0,
      };
    }
    case "export": {
      rejectExtraArguments(args, 1);
      const locales = requestedLocales(flags.locale) ?? [];
      if (locales.length !== 1) throw new Error("translate export requires one --locale <code>; run it once per locale");
      if (!flags.out) throw new Error("translate export requires --out <file.csv|file.json>");
      const out = resolve(flags.out);
      const format = formatOf(out);
      await assertExchangeTarget(projectPath, out, flags.force === "true");
      const layout = resolveMutationLayout(await loadProjectFile(projectPath), flags.layout);
      const translation = buildTranslationFile(layout, locales[0]!, flags.all === "true");
      const published = await publishExchangeFile(out, serializeTranslationFile(translation, format));
      const rows = translation.rows.length;
      return {
        output: json
          ? JSON.stringify({ file: published, layout: layout.id, base: translation.base, locale: translation.locale, rows })
          : `Exported ${rows} ${flags.all === "true" ? "" : "untranslated "}text ${rows === 1 ? "layer" : "layers"} for ${translation.locale} to ${published}`,
        exitCode: 0,
      };
    }
    case "import": {
      if (!file) throw new Error(TRANSLATE_USAGE);
      rejectExtraArguments(args, 2);
      const report = await runImport(projectPath, resolve(file), flags, dependencies);
      return { output: json ? JSON.stringify(report) : formatImport(report), exitCode: report.ok ? 0 : 1 };
    }
    default:
      throw new Error(TRANSLATE_USAGE);
  }
}

function parseCheckReport(output: string): CheckReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error(output.trim() || "The editor did not return a check report");
  }
  const report = parsed as Partial<CheckReport> | null;
  if (!report || typeof report.textMeasured !== "boolean" || !Array.isArray(report.issues)) {
    throw new Error("The editor returned an unexpected check report");
  }
  return report as CheckReport;
}

/**
 * The text measurement `import --render` uses: the same `check --render` the CLI runs, through the
 * editor's render inbox inside an editor run (agent sandboxes cannot render) and through the CLI's
 * own render host in a terminal. Either way the shared renderer measures; there is no second path.
 */
export function createTextMeasure(options: {
  projectPath: string;
  storeSpecsPath: string;
  inbox?: string;
  prepareRender?: () => Promise<void>;
}): { prepare: () => Promise<void>; measure: MeasureLayoutText } {
  const inbox = options.inbox;
  if (inbox) {
    // The editor owns its renderer; there is nothing to set up on this side.
    return {
      prepare: async () => {},
      measure: async (layoutId) => {
        const { output } = await renderThroughEditor("check", { render: "true", json: "true", layout: layoutId }, inbox);
        return parseCheckReport(output);
      },
    };
  }
  return {
    prepare: async () => { await options.prepareRender?.(); },
    measure: async (layoutId) => {
      const { report } = await collectCheckReport({ project: options.projectPath, layout: layoutId, render: "true" }, options.storeSpecsPath);
      return report;
    },
  };
}
