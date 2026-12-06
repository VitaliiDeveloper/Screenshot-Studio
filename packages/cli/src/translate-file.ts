// SPDX-License-Identifier: Apache-2.0
import {
  BYTE_ORDER_MARK,
  EXCHANGE_FIXED_COLUMNS,
  EXCHANGE_MARKUP_COLUMN,
  exchangeCsvRecords,
  type CopyTable,
  type ExchangeFormat,
} from "./copy-commands.js";
import { formatCsv, parseCsv } from "./csv.js";

/**
 * The `translate` exchange file: one target locale's job as CSV or JSON. Export adds read-only
 * status and fit context; parsing keeps only the row keys, source, and translation, and import
 * converts the file to a one-locale copy table.
 */

export const TRANSLATION_FORMAT = "screenshot-studio-translation";
export const TRANSLATION_FORMAT_VERSION = 1;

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
  /** Export sets it: whether `source` and `translation` are bracket markup. Import ignores it and follows the base layer. */
  markup?: boolean;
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

/** CSV context columns, in order, after the translation column. Import ignores their values. */
const CONTEXT_COLUMNS = [
  EXCHANGE_MARKUP_COLUMN, "status", "target_screen", "target_element", "screen_name", "slide", "size", "element_name", "role", "box_width", "box_height",
  "font_size", "line_height", "max_lines", "source_lines", "source_length", "length_hint",
] as const;

export function serializeTranslationFile(file: TranslationFile, format: ExchangeFormat): string {
  if (format === "json") return `${JSON.stringify(file, null, 2)}\n`;
  const cell = (value: string | number | boolean | null | undefined) => value === null || value === undefined ? "" : String(value);
  return `${BYTE_ORDER_MARK}${formatCsv([
    [...EXCHANGE_FIXED_COLUMNS, file.locale, ...CONTEXT_COLUMNS],
    ...file.rows.map((row) => {
      const context = row.context;
      return [
        row.screen, row.element, row.source, row.translation, cell(row.markup), cell(row.status),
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
  if (!header || EXCHANGE_FIXED_COLUMNS.some((column, index) => header[index] !== column) || header.length < 4) {
    throw new Error(`Translation CSV header must start with ${EXCHANGE_FIXED_COLUMNS.join(",")},<locale>`);
  }
  const locale = header[3]!;
  if (locale === "" || (CONTEXT_COLUMNS as readonly string[]).includes(locale) || (EXCHANGE_FIXED_COLUMNS as readonly string[]).includes(locale)) {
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
    rows: exchangeCsvRecords(records, header.length, "Translation").map((record) => {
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

export function parseTranslationFile(text: string, format: ExchangeFormat): TranslationFile {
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
