// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
  applyElementPatch,
  colorMarkupRanges,
  elementLeaves,
  findElementLocation,
  getLayout,
  layoutLocales,
  localeCounterpartScreen,
  markupPalette,
  parseFragmentMarkup,
  parseProject,
  sameMarkupText,
  serializeFragmentMarkup,
  slotCounterpart,
  writeMarkupText,
  type DesignLayout,
  type Project,
  type Screen,
  type TextElement,
  type TextFragment,
} from "@screenshot-studio/core/model";
import { projectMutationLockPath, resolveExistingProjectPath, type ProjectLockOptions } from "@screenshot-studio/core/storage";
import { formatCsv, parseCsv } from "./csv.js";
import { assertTextFontRegistered } from "./element-commands.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectFile, updateProjectFile } from "./project-io.js";
import { publishFileSafely } from "./safe-file-publisher.js";

/** One text layer of a base-locale screen, addressed like `element set <screen> <element>`. */
export interface CopyRow {
  screen: string;
  element: string;
  source: string;
  /** Export sets it: whether the row's cells are bracket markup. Import ignores it and follows the base layer. */
  markup?: boolean;
  text: Record<string, string>;
}

export interface CopyTable {
  /** Only the JSON format records these; CSV carries just the header and rows. */
  layout?: string;
  base?: string;
  locales: string[];
  rows: CopyRow[];
}

export interface CopyImportReport {
  written: number;
  skipped: number;
  unchanged: number;
  warnings: string[];
}

/** `copy` and `translate` exchange files share these formats, key columns, and CSV rules. */
export type ExchangeFormat = "csv" | "json";

const FIXED_COLUMNS = ["screen", "element", "source"] as const;

/** Export marks markup rows in this column, after the text columns; import ignores its values. */
const MARKUP_COLUMN = "markup";

/** Spreadsheets need it to read a UTF-8 CSV as UTF-8; every exchange CSV starts with one. */
export const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const USAGE = [
  "Usage: screenshots copy <command>",
  "  export [--layout <id>] [--locale <code>[,<code>...]] --out <file.csv|file.json> [--force]",
  "  import <file.csv|file.json> [--layout <id>] [--force]",
].join("\n");

export { FIXED_COLUMNS as EXCHANGE_FIXED_COLUMNS, MARKUP_COLUMN as EXCHANGE_MARKUP_COLUMN, USAGE as COPY_USAGE };

/** The exchange format a file's extension names; `kind` ("Copy", "Translation") labels the error. */
export function exchangeFormatOf(file: string, kind: string): ExchangeFormat {
  const extension = extname(file).toLowerCase();
  if (extension === ".csv") return "csv";
  if (extension === ".json") return "json";
  throw new Error(`${kind} file must end in .csv or .json: ${file}`);
}

/**
 * The non-blank data records of an exchange CSV, each checked to have `width` cells. Error row
 * numbers count the header as row 1; `kind` ("Copy", "Translation") labels the error.
 */
export function exchangeCsvRecords(records: readonly string[][], width: number, kind: string): string[][] {
  return records.filter((record) => record.some((cell) => cell !== "")).map((record, index) => {
    if (record.length !== width) {
      throw new Error(`${kind} CSV row ${index + 2} has ${record.length} columns; expected ${width}`);
    }
    return record;
  });
}

/** The comma-separated `--locale` list, trimmed and without empty entries. */
export function requestedLocales(value: string | undefined): string[] | undefined {
  return value?.split(",").map((locale) => locale.trim()).filter(Boolean);
}

/**
 * The target-locale text layer paired with a base-locale layer, or undefined when the pairing is
 * ambiguous; `locked` names what keeps an import from writing it.
 */
export function counterpartText(layout: DesignLayout, base: Screen, elementId: string, locale: string) {
  const screen = localeCounterpartScreen(layout, base, locale);
  const element = screen && slotCounterpart(base, elementId, screen);
  if (!screen || element?.type !== "text") return undefined;
  const parent = findElementLocation(screen, element.id)?.parent;
  return { screen, element, locked: element.locked ? "layer" : parent?.locked ? "group" : undefined };
}

/** The base-locale text layer an exchange row addresses, or undefined when the row names none. */
export function baseTextLayer(
  layout: DesignLayout,
  base: string,
  screenId: string,
  elementId: string,
): { screen: Screen; leaf: TextElement } | undefined {
  const screen = layout.screens.find((candidate) => candidate.id === screenId && candidate.locale === base);
  const leaf = screen && findElementLocation(screen, elementId)?.element;
  return screen && leaf?.type === "text" ? { screen, leaf } : undefined;
}

/**
 * A text layer as an exchange cell. Every cell of a row whose base layer has highlights is bracket
 * markup (`Track your [sleep]`, literal brackets escaped); every other row stays plain content, so
 * literal brackets in existing copy and in files exported before markup keep their meaning.
 */
export function exchangeCell(element: TextElement, marked: boolean): string {
  return marked ? serializeFragmentMarkup(element.content, element.fragments) : element.content;
}

/**
 * The text and highlights a markup cell writes to `target`. The n-th highlight takes the colour of
 * the target's own n-th highlight, else the base layer's, so an unedited round trip keeps the
 * target's colours; highlights past both take the last colour.
 */
export function readMarkupCell(
  cell: string,
  base: TextElement,
  target: TextElement | undefined,
): { content: string; fragments: TextFragment[] | undefined } | { error: string } {
  const parsed = parseFragmentMarkup(cell);
  if ("error" in parsed) return { error: `invalid highlight markup: ${parsed.error}` };
  return { content: parsed.content, fragments: colorMarkupRanges(parsed.ranges, markupPalette(target?.fragments, base.fragments)) };
}

export function layoutLocalesSplit(layout: DesignLayout): { base: string; others: string[] } {
  const [base, ...others] = layoutLocales(layout);
  if (!base) throw new Error("Layout has no screens");
  return { base, others };
}

export function buildCopyTable(layout: DesignLayout, requested?: readonly string[]): CopyTable {
  const { base, others } = layoutLocalesSplit(layout);
  const locales = requested && requested.length > 0 ? [...new Set(requested)] : others;
  for (const locale of locales) {
    if (locale === base) throw new Error(`"${locale}" is the base locale; it is the source column`);
    if (!others.includes(locale)) throw new Error(`Unknown locale "${locale}"; layout locales: ${[base, ...others].join(", ")}`);
    if ([...FIXED_COLUMNS, MARKUP_COLUMN].includes(locale)) throw new Error(`Locale "${locale}" collides with a column name`);
  }
  const rows = layout.screens.filter((screen) => screen.locale === base).flatMap((screen) =>
    screen.elements.flatMap(elementLeaves).flatMap((leaf): CopyRow[] => {
      if (leaf.type !== "text") return [];
      const marked = leaf.fragments !== undefined;
      return [{
        screen: screen.id,
        element: leaf.id,
        source: exchangeCell(leaf, marked),
        markup: marked,
        text: Object.fromEntries(locales.map((locale) => {
          const target = counterpartText(layout, screen, leaf.id, locale)?.element;
          return [locale, target ? exchangeCell(target, marked) : ""];
        })),
      }];
    }));
  return { layout: layout.id, base, locales, rows };
}

export function serializeCopyTable(table: CopyTable, format: ExchangeFormat): string {
  if (format === "json") return `${JSON.stringify(table, null, 2)}\n`;
  return `${BYTE_ORDER_MARK}${formatCsv([
    [...FIXED_COLUMNS, ...table.locales, MARKUP_COLUMN],
    ...table.rows.map((row) => [
      row.screen, row.element, row.source, ...table.locales.map((locale) => row.text[locale] ?? ""), String(row.markup ?? ""),
    ]),
  ])}`;
}

function parseJsonTable(text: string): CopyTable {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Copy file is not valid JSON");
  }
  const { layout, base, locales, rows } = (parsed ?? {}) as Record<string, unknown>;
  const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
  if (!isStrings(locales) || !Array.isArray(rows)) throw new Error('Copy JSON needs "locales" (strings) and "rows" (array)');
  if (new Set(locales).size !== locales.length) throw new Error("Copy JSON repeats a locale");
  for (const [index, row] of rows.entries()) {
    const { screen, element, source, text: cells } = (row ?? {}) as Record<string, unknown>;
    const valid = typeof screen === "string" && typeof element === "string" && typeof source === "string"
      && typeof cells === "object" && cells !== null
      && Object.values(cells).every((cell) => typeof cell === "string");
    if (!valid) throw new Error(`Copy JSON row ${index + 1} needs string "screen", "element", "source" and a "text" object of strings`);
  }
  return {
    ...(typeof layout === "string" ? { layout } : {}),
    ...(typeof base === "string" ? { base } : {}),
    locales,
    rows: rows as CopyRow[],
  };
}

function parseCsvTable(text: string): CopyTable {
  const [header, ...records] = parseCsv(text);
  if (!header || FIXED_COLUMNS.some((column, index) => header[index] !== column)) {
    throw new Error(`Copy CSV header must start with ${FIXED_COLUMNS.join(",")}`);
  }
  // Files exported before the markup column have only locale columns after `source`.
  const columns = header.slice(FIXED_COLUMNS.length);
  const locales = columns.filter((column) => column !== MARKUP_COLUMN);
  if (header.some((column) => column === "")) throw new Error("Copy CSV header has an empty column name");
  if (new Set(columns).size !== columns.length) throw new Error("Copy CSV repeats a column");
  return {
    locales,
    rows: exchangeCsvRecords(records, header.length, "Copy").map((record) => {
      const [screen, element, source, ...cells] = record as [string, string, string, ...string[]];
      const text = Object.fromEntries(columns.flatMap((column, index) => (column === MARKUP_COLUMN ? [] : [[column, cells[index]!]])));
      return { screen, element, source, text };
    }),
  };
}

export function parseCopyTable(text: string, format: ExchangeFormat): CopyTable {
  return format === "json" ? parseJsonTable(text) : parseCsvTable(text);
}

/**
 * Writes translated cells through the same `applyElementPatch` and `parseProject` path as
 * `element set`, with `content` as the only patched field so geometry and direction stay put. A row
 * whose base layer has highlights reads each cell as markup and replaces the target's highlights
 * with the cell's (`readMarkupCell`); whether a row is markup follows the base layer now, and a file
 * exported under the other rule fails the staleness check. Structural problems throw before
 * anything is applied; the caller's lock then writes nothing.
 */
export function applyCopyTable(
  project: Project,
  layout: DesignLayout,
  table: CopyTable,
  force: boolean,
): { project: Project; report: CopyImportReport } {
  const { base, others } = layoutLocalesSplit(layout);
  if (table.base !== undefined && table.base !== base) {
    throw new Error(`Copy file base locale "${table.base}" differs from the layout's "${base}"`);
  }
  for (const locale of table.locales) {
    if (locale === base) throw new Error(`"${locale}" is the base locale and cannot be imported`);
    if (!others.includes(locale)) throw new Error(`Unknown locale column "${locale}"; layout locales: ${others.join(", ")}`);
  }

  const unknown: string[] = [];
  const seen = new Set<string>();
  const resolved = table.rows.map((row) => {
    const key = JSON.stringify([row.screen, row.element]);
    const label = `${row.screen}/${row.element}`;
    const layer = baseTextLayer(layout, base, row.screen, row.element);
    if (!layer) {
      unknown.push(label);
      return undefined;
    }
    if (seen.has(key)) throw new Error(`Copy file repeats row ${label}`);
    seen.add(key);
    return { row, ...layer };
  });
  if (unknown.length > 0) {
    throw new Error(`Unknown base-locale text layers (nothing written): ${unknown.join(", ")}`);
  }

  const next = structuredClone(project);
  const nextLayout = getLayout(next, layout.id);
  const report: CopyImportReport = { written: 0, skipped: 0, unchanged: 0, warnings: [] };
  for (const { row, screen, leaf } of resolved as NonNullable<typeof resolved[number]>[]) {
    const marked = leaf.fragments !== undefined;
    const stale = exchangeCell(leaf, marked) !== row.source;
    for (const locale of table.locales) {
      const cell = row.text[locale] ?? "";
      if (cell === "") continue;
      const label = `${row.screen}/${row.element} [${locale}]`;
      const target = counterpartText(layout, screen, row.element, locale);
      const read = marked ? readMarkupCell(cell, leaf, target?.element) : undefined;
      const unchanged = target !== undefined && (read === undefined
        ? target.element.content === cell
        : !("error" in read) && sameMarkupText(target.element, read.content, read.fragments));
      if (unchanged) {
        report.unchanged += 1;
        continue;
      }
      if (stale && !force) {
        report.skipped += 1;
        report.warnings.push(`Skipped ${label}: base text or highlights changed since export (use --force to write anyway)`);
        continue;
      }
      if (!target) {
        report.skipped += 1;
        report.warnings.push(`Skipped ${label}: no matching text layer in ${locale} (screen or layer structure differs)`);
        continue;
      }
      if (target.locked) {
        report.skipped += 1;
        report.warnings.push(`Skipped ${label}: ${target.locked} is locked`);
        continue;
      }
      if (read && "error" in read) {
        report.skipped += 1;
        report.warnings.push(`Skipped ${label}: ${read.error}`);
        continue;
      }
      const nextScreen = nextLayout.screens.find((candidate) => candidate.id === target.screen.id)!;
      const element = findElementLocation(nextScreen, target.element.id)!.element as TextElement;
      if (read) writeMarkupText(element, read.content, read.fragments);
      else applyElementPatch(element, { content: cell });
      assertTextFontRegistered(next, element);
      report.written += 1;
    }
  }
  return { project: report.written === 0 ? project : parseProject(next), report };
}

/** Resolves links in the longest existing prefix, so a not-yet-created file compares canonically. */
async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    // Only a not-yet-created path falls back to its parent; anything else leaves the guard unproven.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = dirname(path);
    return parent === path ? path : join(await canonicalPath(parent), basename(path));
  }
}

/** The exchange file must never replace the project document, its lock file, or project assets. */
async function assertOutsideProject(projectPath: string, out: string): Promise<void> {
  const project = await resolveExistingProjectPath(projectPath);
  const canonicalOut = await canonicalPath(out);
  const assets = join(dirname(project), "assets") + sep;
  if (canonicalOut === project || canonicalOut === projectMutationLockPath(project) || canonicalOut.startsWith(assets)) {
    throw new Error(`--out must not target the project document, its lock file, or project assets: ${out}`);
  }
}

/**
 * Refuses an exchange-file target that is the project document, its lock file, or under `assets/`,
 * and an existing file unless `force` is set. Run before reading the project, so a refusal is cheap.
 */
export async function assertExchangeTarget(projectPath: string, out: string, force: boolean): Promise<void> {
  await assertOutsideProject(projectPath, out);
  if (!force && await lstat(out).then(() => true, () => false)) {
    throw new Error(`${out} already exists; pass --force to replace it`);
  }
}

/** Publishes an exchange file through the safe publisher; returns the published path. */
export async function publishExchangeFile(out: string, text: string): Promise<string> {
  const publication = await publishFileSafely({
    root: dirname(out),
    relativePath: basename(out),
    bytes: new TextEncoder().encode(text),
    replace: true,
  });
  return publication.path;
}

function formatReport(report: CopyImportReport): string {
  return [...report.warnings, `Written ${report.written}, skipped ${report.skipped}, unchanged ${report.unchanged}`].join("\n");
}

export async function runCopyCommand(
  projectPath: string,
  args: string[],
  flags: Record<string, string>,
  lockOptions: ProjectLockOptions = {},
): Promise<string> {
  const [subcommand, file, extra] = args;
  const json = flags.json === "true";
  if (subcommand === "export" && file === undefined) {
    if (!flags.out) throw new Error("copy export requires --out <file.csv|file.json>");
    const out = resolve(flags.out);
    const format = exchangeFormatOf(out, "Copy");
    await assertExchangeTarget(projectPath, out, flags.force === "true");
    const layout = resolveMutationLayout(await loadProjectFile(projectPath), flags.layout);
    const table = buildCopyTable(layout, requestedLocales(flags.locale));
    const published = await publishExchangeFile(out, serializeCopyTable(table, format));
    if (json) return JSON.stringify({ file: published, layout: layout.id, base: table.base, locales: table.locales, rows: table.rows.length });
    return `Exported ${table.rows.length} text layers x ${table.locales.length} locales to ${published}`;
  }
  if (subcommand === "import" && file && extra === undefined) {
    if (flags.out !== undefined || flags.locale !== undefined) throw new Error("--out and --locale apply only to copy export");
    const path = resolve(file);
    const table = parseCopyTable(await readFile(path, "utf8"), exchangeFormatOf(path, "Copy"));
    const { value } = await updateProjectFile(projectPath, (project) => {
      const layout = resolveMutationLayout(project, flags.layout ?? table.layout);
      const result = applyCopyTable(project, layout, table, flags.force === "true");
      return { project: result.project, value: result.report };
    }, lockOptions);
    return json ? JSON.stringify(value) : formatReport(value);
  }
  throw new Error(USAGE);
}
