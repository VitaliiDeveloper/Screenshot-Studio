// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { elementLeaves, sameSizeRow, type DesignLayout, type Screen, type TextElement } from "@screenshot-studio/core/model";
import { counterpartText, exchangeCell, layoutLocalesSplit } from "./copy-commands.js";
import { boxLineCapacity, explicitLines, graphemeLength, lengthHint } from "./translate-fit.js";
import {
  TRANSLATION_FORMAT,
  TRANSLATION_FORMAT_VERSION,
  type TranslationContext,
  type TranslationFile,
  type TranslationRow,
  type TranslationStatus,
} from "./translate-file.js";

/**
 * What a target locale still has to translate: `translate status` counts it per locale and
 * `translate export` turns it into a one-locale job with the target layer's fit context.
 */

export interface LocaleStatus {
  locale: string;
  total: number;
  translated: number;
  untranslated: number;
  unmatched: string[];
  locked: string[];
}

interface ClassifiedRow {
  screen: Screen;
  leaf: TextElement;
  status: TranslationStatus;
  target?: { screen: Screen; element: TextElement };
}

type WritableRow = ClassifiedRow & { target: NonNullable<ClassifiedRow["target"]> };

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

/** Returns the layout's base locale after checking `locale` is one of its other locales. */
export function assertTargetLocale(layout: DesignLayout, locale: string): string {
  const { base, others } = layoutLocalesSplit(layout);
  if (locale === base) throw new Error(`"${locale}" is the base locale; translate into one of: ${others.join(", ") || "(none)"}`);
  if (!others.includes(locale)) {
    throw new Error(`Unknown locale "${locale}"; layout locales: ${[base, ...others].join(", ")}. Create it first with screenshots locale add ${locale} --from ${base}`);
  }
  return base;
}

function sizeLabel(screen: Screen): string {
  return `${screen.platform}/${screen.device}${screen.storeTargetId === undefined ? "" : `@${screen.storeTargetId}`}`;
}

function slideNumber(layout: DesignLayout, screen: Screen): number {
  return layout.screens.filter((candidate) => candidate.locale === screen.locale && sameSizeRow(candidate, screen)).indexOf(screen) + 1;
}

function contextOf(layout: DesignLayout, row: WritableRow): TranslationContext {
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
    .filter((row): row is WritableRow => row.status === "untranslated" || (all && row.status === "translated"))
    .map((row): TranslationRow => {
      const marked = row.leaf.fragments !== undefined;
      return {
        screen: row.screen.id,
        element: row.leaf.id,
        source: exchangeCell(row.leaf, marked),
        markup: marked,
        translation: row.status === "translated" ? exchangeCell(row.target.element, marked) : "",
        status: row.status,
        context: contextOf(layout, row),
      };
    });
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
