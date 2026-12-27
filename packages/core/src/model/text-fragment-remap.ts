// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { TextElement, TextFragment } from "./schema.js";

/**
 * Carries colour fragments over a content edit. The edit is the span between the longest common
 * prefix and suffix of the two texts, widened to grapheme boundaries so no edge lands inside a
 * character. A fragment before the span keeps its offsets, one after it shifts, and one that contains
 * it grows or shrinks with it; an insertion at a fragment's edge stays outside the fragment. A
 * fragment with an edge strictly inside the span is dropped, because nothing says which part of the
 * new text it covers. Returns undefined when no fragment survives.
 */
export function remapFragments(
  before: string,
  after: string,
  fragments: readonly TextFragment[],
): TextFragment[] | undefined {
  const { start, beforeEnd, afterEnd } = before === after
    ? { start: before.length, beforeEnd: before.length, afterEnd: after.length }
    : editSpan(before, after);
  const delta = afterEnd - beforeEnd;
  const kept = fragments.flatMap((fragment): TextFragment[] => {
    if (fragment.end <= start) return [{ ...fragment }];
    if (fragment.start >= beforeEnd) return [{ ...fragment, start: fragment.start + delta, end: fragment.end + delta }];
    if (fragment.start <= start && fragment.end >= beforeEnd) {
      const end = fragment.end + delta;
      return end > fragment.start ? [{ ...fragment, end }] : [];
    }
    return [];
  });
  return kept.length > 0 ? kept : undefined;
}

/**
 * Writes `content` to a text element and carries its fragments over the edit with `remapFragments`,
 * so no write keeps offsets that index the old text.
 */
export function writeTextContent(element: TextElement, content: string): void {
  if (content === element.content) return;
  // Unvalidated input can carry a non-string; project validation reports it by field path.
  if (typeof content !== "string") {
    element.content = content;
    return;
  }
  const fragments = element.fragments && remapFragments(element.content, content, element.fragments);
  element.content = content;
  if (fragments) element.fragments = fragments;
  else delete element.fragments;
}

function editSpan(before: string, after: string): { start: number; beforeEnd: number; afterEnd: number } {
  const limit = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < limit && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (
    suffix < limit - prefix
    && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) suffix += 1;
  const beforeBounds = graphemeBoundaries(before);
  const afterBounds = graphemeBoundaries(after);
  while (prefix > 0 && !(beforeBounds.has(prefix) && afterBounds.has(prefix))) prefix -= 1;
  while (suffix > 0 && !(beforeBounds.has(before.length - suffix) && afterBounds.has(after.length - suffix))) {
    suffix -= 1;
  }
  return { start: prefix, beforeEnd: before.length - suffix, afterEnd: after.length - suffix };
}

function graphemeBoundaries(text: string): Set<number> {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return new Set([...[...segmenter.segment(text)].map((segment) => segment.index), text.length]);
}
