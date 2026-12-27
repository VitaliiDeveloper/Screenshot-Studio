// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { splitsSurrogatePair } from "./schema-project-rules.js";
import { TEXT_FRAGMENTS_MAX, type TextElement, type TextFragment } from "./schema.js";

/**
 * Bracket markup for a text layer's colour fragments, used only where text leaves the project as a
 * string: copy and translation files, and `element text --markup`. `Track your [sleep]` highlights
 * "sleep". `\[`, `\]` and `\\` stand for the literal characters; a backslash before anything else is
 * kept as written. The document itself always stores plain content and UTF-16 ranges.
 */

export interface MarkupRange {
  start: number;
  end: number;
}

export interface ParsedMarkup {
  content: string;
  ranges: MarkupRange[];
}

const escapeMarkup = (text: string) => text.replace(/[[\]\\]/g, (char) => `\\${char}`);

/** `content` with each fragment in brackets and every literal bracket and backslash escaped. */
export function serializeFragmentMarkup(content: string, fragments: readonly TextFragment[] = []): string {
  let markup = "";
  let cursor = 0;
  for (const { start, end } of fragments) {
    markup += `${escapeMarkup(content.slice(cursor, start))}[${escapeMarkup(content.slice(start, end))}]`;
    cursor = end;
  }
  return markup + escapeMarkup(content.slice(cursor));
}

/** The plain content and highlight ranges of bracket markup, or why it cannot be read. */
export function parseFragmentMarkup(markup: string): ParsedMarkup | { error: string } {
  let content = "";
  const ranges: MarkupRange[] = [];
  let open: { offset: number; index: number } | undefined;
  // Error positions count code points, so an emoji before the bracket counts once.
  const at = (index: number) => [...markup.slice(0, index)].length + 1;
  for (let index = 0; index < markup.length; index += 1) {
    const char = markup[index]!;
    const next = markup[index + 1];
    if (char === "\\" && (next === "[" || next === "]" || next === "\\")) {
      content += next;
      index += 1;
    } else if (char === "[") {
      if (open) return { error: `"[" at character ${at(index)} opens a highlight inside another; highlights cannot nest` };
      open = { offset: content.length, index };
    } else if (char === "]") {
      if (!open) return { error: `"]" at character ${at(index)} closes no highlight; write \\] for a literal bracket` };
      if (open.offset === content.length) return { error: `empty highlight "[]" at character ${at(open.index)}` };
      ranges.push({ start: open.offset, end: content.length });
      open = undefined;
    } else {
      content += char;
    }
  }
  if (open) return { error: `"[" at character ${at(open.index)} is never closed; write \\[ for a literal bracket` };
  if (ranges.length > TEXT_FRAGMENTS_MAX) {
    return { error: `${ranges.length} highlights; a text layer holds at most ${TEXT_FRAGMENTS_MAX}` };
  }
  if (ranges.some(({ start, end }) => splitsSurrogatePair(content, start) || splitsSurrogatePair(content, end))) {
    return { error: "a highlight edge splits a character" };
  }
  return { content, ranges };
}

/**
 * Colours for markup highlights by position: the n-th highlight takes the colour of the first layer
 * in `layers` that has an n-th fragment. Markup carries no colour, so a translation that reorders
 * differently coloured highlights swaps their colours.
 */
export function markupPalette(...layers: Array<readonly TextFragment[] | undefined>): string[] {
  const length = Math.max(0, ...layers.map((fragments) => fragments?.length ?? 0));
  return Array.from({ length }, (_, index) => layers.find((fragments) => fragments?.[index])![index]!.color);
}

/**
 * Fragments for parsed markup: the n-th range takes `palette[n]`, and ranges past the end of the
 * palette take its last colour. Undefined when the markup has no highlights.
 */
export function colorMarkupRanges(ranges: readonly MarkupRange[], palette: readonly string[]): TextFragment[] | undefined {
  if (ranges.length === 0) return undefined;
  if (palette.length === 0) throw new Error("Markup highlights need at least one colour");
  return ranges.map(({ start, end }, index) => ({ start, end, color: palette[Math.min(index, palette.length - 1)]! }));
}

/** Writes markup-read text to a layer, replacing its fragments rather than remapping them. */
export function writeMarkupText(element: TextElement, content: string, fragments: TextFragment[] | undefined): void {
  element.content = content;
  if (fragments) element.fragments = fragments;
  else delete element.fragments;
}

/** Whether a layer already holds exactly this text and these fragments. */
export function sameMarkupText(element: TextElement, content: string, fragments: readonly TextFragment[] | undefined): boolean {
  const own = element.fragments ?? [];
  const other = fragments ?? [];
  return element.content === content && own.length === other.length && own.every((fragment, index) => (
    fragment.start === other[index]!.start && fragment.end === other[index]!.end && fragment.color === other[index]!.color
  ));
}
