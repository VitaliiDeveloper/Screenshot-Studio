// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { TEXT_FRAGMENTS_MAX, type TextFragment } from "./schema.js";

/**
 * `fragments` with `range` drawn in `color`, or with no highlight left in `range` when `color` is
 * null. Highlights the range overlaps are cut back to its edges, and touching highlights of one
 * colour merge, so colouring the same words twice never adds a highlight. Returns undefined
 * fragments when none is left, and an error for a range that ends before it starts or a result
 * that would exceed `TEXT_FRAGMENTS_MAX`.
 */
export function colorFragmentRange(
  fragments: readonly TextFragment[] | undefined,
  range: { start: number; end: number },
  color: string | null,
): { fragments: TextFragment[] | undefined } | { error: string } {
  if (range.end < range.start) return { error: "A highlight range cannot end before it starts" };
  const kept = (fragments ?? []).flatMap((fragment): TextFragment[] => {
    if (fragment.end <= range.start || fragment.start >= range.end) return [{ ...fragment }];
    return [
      ...(fragment.start < range.start ? [{ ...fragment, end: range.start }] : []),
      ...(fragment.end > range.end ? [{ ...fragment, start: range.end }] : []),
    ];
  });
  if (color !== null && range.end > range.start) kept.push({ start: range.start, end: range.end, color });
  kept.sort((left, right) => left.start - right.start);
  const merged: TextFragment[] = [];
  for (const fragment of kept) {
    const last = merged.at(-1);
    if (last && last.end === fragment.start && sameHexColor(last.color, fragment.color)) last.end = fragment.end;
    else merged.push(fragment);
  }
  if (merged.length > TEXT_FRAGMENTS_MAX) return { error: `A text layer holds at most ${TEXT_FRAGMENTS_MAX} highlights` };
  return { fragments: merged.length > 0 ? merged : undefined };
}

/** Whether two schema hex colours (`#RGB`, `#RRGGBB` or `#RRGGBBAA`, any case) paint the same. */
export function sameHexColor(left: string, right: string): boolean {
  return normalizedHex(left) === normalizedHex(right);
}

function normalizedHex(color: string): string {
  const hex = color.slice(1).toUpperCase();
  const long = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  return long.length === 6 ? `${long}FF` : long;
}
