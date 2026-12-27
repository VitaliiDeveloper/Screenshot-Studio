// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { parseFragmentMarkup, type DesignLayout, type Screen, type TextElement } from "@screenshot-studio/core/model";
import type { CheckReport } from "./check-command.js";
import { baseTextLayer, counterpartText } from "./copy-commands.js";
import type { TranslationFile, TranslationRow } from "./translate-file.js";

/**
 * Fit of imported translations. Node has no glyph metrics, so the static checks count lines,
 * graphemes, and padding against the layer box; only `--render` measures overflow, through the
 * shared renderer's `check --render` report.
 */

/**
 * A translation longer than this many times its source (rounded up, and at least
 * `LENGTH_SLACK` graphemes more) is reported as a fit risk. It is a review prompt, not a
 * measurement: only `--render` measures glyphs, with the renderer the export uses.
 */
export const LENGTH_GROWTH = 1.3;
export const LENGTH_SLACK = 4;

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

/** A target layer that holds a translation from the file. */
export interface FitTarget {
  row: TranslationRow;
  screen: Screen;
  element: TextElement;
  /** The row's cells as the text they render, without highlight markup. */
  source: string;
  translation: string;
}

function visibleText(cell: string): string | undefined {
  const parsed = parseFragmentMarkup(cell);
  return "error" in parsed ? undefined : parsed.content;
}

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

/** The target layers that now hold this file's translations, written now or already equal. */
export function fitTargets(layout: DesignLayout, base: string, file: TranslationFile): FitTarget[] {
  return file.rows.flatMap((row): FitTarget[] => {
    if (row.translation === "") return [];
    const layer = baseTextLayer(layout, base, row.screen, row.element);
    const target = layer && counterpartText(layout, layer.screen, row.element, file.locale);
    if (!layer || !target) return [];
    const marked = layer.leaf.fragments !== undefined;
    const translation = marked ? visibleText(row.translation) : row.translation;
    if (translation === undefined || target.element.content !== translation) return [];
    const source = (marked ? visibleText(row.source) : undefined) ?? row.source;
    return [{ row, screen: target.screen, element: target.element, source, translation }];
  });
}

function fixHint(target: FitTarget): string {
  return `shorten it, or resize the layer: screenshots element set ${target.screen.id} ${target.element.id} --json '{"size":<smaller>}' (or a larger "height"/"width")`;
}

export function staticFitIssues(targets: FitTarget[]): FitIssue[] {
  return targets.flatMap((target): FitIssue[] => {
    const { row, screen, element, source, translation } = target;
    const where = { screen: row.screen, element: row.element, targetScreen: screen.id, targetElement: element.id };
    const label = `${screen.id}/${element.id}`;
    const issues: FitIssue[] = [];
    const capacity = boxLineCapacity(element);
    const lines = explicitLines(translation);
    if (lines > capacity) {
      issues.push({
        ...where,
        kind: "line-limit",
        level: "error",
        message: `${label}: ${lines} ${lines === 1 ? "line" : "lines"} but the box holds ${capacity}; the renderer drops the rest. Fix: ${fixHint(target)}`,
      });
    }
    const length = graphemeLength(translation);
    const hint = lengthHint(graphemeLength(source));
    if (length > hint) {
      issues.push({
        ...where,
        kind: "length-risk",
        level: "warning",
        message: `${label}: ${length} characters against a hint of ${hint} (source ${graphemeLength(source)}); verify the fit with --render`,
      });
    }
    if (translation !== translation.trim() && source === source.trim()) {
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

/** The measured overflows of `targets` in `locale`, and how many other layers there also overflow. */
export function measuredFitIssues(report: CheckReport, targets: FitTarget[], locale: string): { issues: FitIssue[]; others: number } {
  const byLayer = new Map(targets.map((target) => [JSON.stringify([target.screen.id, target.element.id]), target]));
  const overflows = report.issues.filter((issue) => issue.kind === "text-overflow" && issue.locale === locale);
  const issues: FitIssue[] = [];
  let others = 0;
  for (const overflow of overflows) {
    const target = byLayer.get(JSON.stringify([overflow.screenId, overflow.elementId]));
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

export function notMeasured(reasons: string[]): FitIssue {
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
