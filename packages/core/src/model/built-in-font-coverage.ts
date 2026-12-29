// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { BUILT_IN_FONT_IDENTITIES } from "./built-in-fonts.js";
import { fontIdentityKey, type FontIdentity } from "./font-identity.js";
import { BUILT_IN_FONT_CMAPS } from "./built-in-font-cmaps.js";

/**
 * Code points each built-in identity draws from bundled bytes: its primary face plus its script
 * faces within their `unicode-range`. Any other character falls back to whatever font the host
 * system has, so the same project would render differently per machine.
 */
const coverage = new Map<string, readonly (readonly [number, number])[]>();
for (const entry of BUILT_IN_FONT_CMAPS) {
  const ranges = entry.ranges.split(",").map((range): readonly [number, number] => {
    const [start, end = start] = range.split("-").map((hex) => Number.parseInt(hex, 16)) as [number, number?];
    return [start, end];
  });
  for (const [family, weight] of entry.identities) coverage.set(fontIdentityKey({ family, weight }), ranges);
}
for (const identity of BUILT_IN_FONT_IDENTITIES) {
  if (!coverage.has(fontIdentityKey(identity))) {
    throw new Error(`Built-in font "${identity.family}" ${identity.weight} has no coverage entry`);
  }
}

// Characters without ink never reach a font's glyphs in a way that changes output.
const NO_GLYPH = /[\p{Cc}\p{Cf}\p{Z}\u{FE00}-\u{FE0F}\u{E0100}-\u{E01EF}]/u;

/** Whether a built-in identity draws `codePoint` from bundled bytes; false for any other identity. */
export function builtInFontCovers(identity: FontIdentity, codePoint: number): boolean {
  const ranges = coverage.get(fontIdentityKey(identity));
  if (!ranges) return false;
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [start, end] = ranges[middle]!;
    if (codePoint < start) high = middle - 1;
    else if (codePoint > end) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * Distinct characters of `text`, in first-seen order, that a built-in identity cannot draw.
 * Returns an empty list for project fonts, whose files core cannot inspect.
 */
export function uncoveredBuiltInCharacters(identity: FontIdentity, text: string): string[] {
  if (!coverage.has(fontIdentityKey(identity))) return [];
  const missing = new Set<string>();
  for (const character of text) {
    if (NO_GLYPH.test(character)) continue;
    if (!builtInFontCovers(identity, character.codePointAt(0)!)) missing.add(character);
  }
  return [...missing];
}

const SCRIPT_LABELS: readonly (readonly [string, RegExp])[] = [
  ["CJK ideographs", /\p{Script=Han}/u],
  ["Japanese kana", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["Korean Hangul", /\p{Script=Hangul}/u],
  ["Bopomofo", /\p{Script=Bopomofo}/u],
  ["Thai", /\p{Script=Thai}/u],
  ["Devanagari", /\p{Script=Devanagari}/u],
  ["Bengali", /\p{Script=Bengali}/u],
  ["Tamil", /\p{Script=Tamil}/u],
  ["Armenian", /\p{Script=Armenian}/u],
  ["Georgian", /\p{Script=Georgian}/u],
  ["Latin Extended", /\p{Script=Latin}/u],
  ["CJK punctuation", /[\u3000-\u303F\uFF00-\uFFEF]/u],
  ["emoji", /\p{Extended_Pictographic}/u],
];

/** Human-readable script names for uncovered characters, in first-seen order. */
export function scriptLabels(characters: readonly string[]): string[] {
  const labels = new Set<string>();
  for (const character of characters) {
    labels.add(SCRIPT_LABELS.find(([, pattern]) => pattern.test(character))?.[0] ?? "other characters");
  }
  return [...labels];
}
