// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { TextFragment } from "@screenshot-studio/core/model";

// The renderer places a fragment by measuring the logical prefix of its line on the canvas. That is
// exact only when the prefix is one visual span from the line's start edge, and when the prefix
// shapes the same alone as in context. These rules find the edges where either fails. They err
// towards blocking: a blocked edge costs the author a nudge, a missed one ships a misplaced colour.

export type FragmentPlacementReason = "grapheme" | "mixed-direction" | "joined-word";

const REASON_ORDER: readonly FragmentPlacementReason[] = ["grapheme", "mixed-direction", "joined-word"];

const REASON_TEXT: Record<FragmentPlacementReason, string> = {
  grapheme: "an edge splits a character",
  "mixed-direction": "an edge falls inside text of the other writing direction",
  "joined-word": "an edge splits a word whose letters join",
};

/** One sentence for a fragment-placement issue, shared by the editor and `screenshots check`. */
export function fragmentPlacementMessage(reasons: readonly FragmentPlacementReason[]): string {
  return `Highlight cannot be placed exactly: ${reasons.map((reason) => REASON_TEXT[reason]).join("; ")}`;
}

/** Why the canvas cannot place these fragments exactly, in a fixed order; empty when it can. */
export function fragmentPlacementReasons(
  content: string,
  direction: "ltr" | "rtl",
  fragments: readonly TextFragment[],
): FragmentPlacementReason[] {
  const edges = [...new Set(fragments.flatMap(({ start, end }) => [start, end]))].filter((edge) => !freeEdge(content, edge));
  if (edges.length === 0) return [];
  const blocked = edgeCheck(content, direction);
  const found = new Set(edges.flatMap(blocked));
  return REASON_ORDER.filter((reason) => found.has(reason));
}

/**
 * `range` widened until the canvas can place both edges exactly: the start moves towards the text's
 * start and the end towards its end, each to the nearest edge `fragmentPlacementReasons` accepts.
 * The text's ends always qualify, so a selection inside a joined word grows to the word and one
 * inside text of the other writing direction grows to that whole run.
 */
export function snapFragmentRange(
  content: string,
  direction: "ltr" | "rtl",
  range: { start: number; end: number },
): { start: number; end: number } {
  let start = Math.max(0, Math.min(range.start, content.length));
  let end = Math.max(start, Math.min(range.end, content.length));
  if (freeEdge(content, start) && freeEdge(content, end)) return { start, end };
  const blocked = edgeCheck(content, direction);
  while (blocked(start).length > 0) start -= 1;
  while (blocked(end).length > 0) end += 1;
  return { start, end };
}

/** The text's ends and line breaks start a new canvas line, so an edge there is always exact. */
function freeEdge(content: string, edge: number): boolean {
  return edge <= 0 || edge >= content.length || content[edge - 1] === "\n" || content[edge] === "\n";
}

/** The reasons one edge cannot be placed exactly, with the text's boundaries and levels computed once. */
function edgeCheck(content: string, direction: "ltr" | "rtl"): (edge: number) => FragmentPlacementReason[] {
  const boundaries = graphemeBoundaries(content);
  const levels = bidiLevels(content, direction);
  const base = direction === "rtl" ? 1 : 0;
  return (edge) => {
    if (freeEdge(content, edge)) return [];
    const reasons: FragmentPlacementReason[] = [];
    if (!boundaries.has(edge)) reasons.push("grapheme");
    if (levels[edge - 1]! > base && levels[edge]! > base) reasons.push("mixed-direction");
    if (splitsJoinedWord(content, edge)) reasons.push("joined-word");
    return reasons;
  };
}

function graphemeBoundaries(text: string): Set<number> {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return new Set([...segmenter.segment(text)].map((segment) => segment.index));
}

const JOINING_LETTER =
  /^[\p{Script_Extensions=Arabic}\p{Script_Extensions=Syriac}\p{Script_Extensions=Nko}\p{Script_Extensions=Mongolian}\p{Script_Extensions=Adlam}\p{Script_Extensions=Hanifi_Rohingya}\p{Script_Extensions=Mandaic}]$/u;
const JOIN_TRANSPARENT = /^[\p{M}\u{200D}]$/u;

function splitsJoinedWord(text: string, edge: number): boolean {
  const isJoiningLetter = (char: string) => JOINING_LETTER.test(char) && /^\p{L}$/u.test(char);
  const before = [...text.slice(0, edge)].reverse().find((char) => !JOIN_TRANSPARENT.test(char));
  const after = [...text.slice(edge)].find((char) => !JOIN_TRANSPARENT.test(char));
  return before !== undefined && after !== undefined && isJoiningLetter(before) && isJoiningLetter(after);
}

// Reduced Unicode Bidirectional Algorithm (UAX #9): implicit levels only, rules W1–W7, N1–N2 and
// I1–I2, with bidi classes approximated from script extensions (so the Arabic tatweel counts as
// Arabic) and general category. No explicit embeddings
// or isolates. A paragraph is a `\n`-separated block, as Konva splits them.

type BidiClass = "L" | "R" | "AL" | "EN" | "AN" | "ES" | "ET" | "CS" | "NSM" | "ON";

const AL_SCRIPT = /^[\p{Script_Extensions=Arabic}\p{Script_Extensions=Syriac}\p{Script_Extensions=Thaana}\p{Script_Extensions=Hanifi_Rohingya}\u{061C}]$/u;
const R_SCRIPT =
  /^[\p{Script_Extensions=Hebrew}\p{Script_Extensions=Nko}\p{Script_Extensions=Samaritan}\p{Script_Extensions=Mandaic}\p{Script_Extensions=Adlam}\p{Script_Extensions=Mende_Kikakui}\p{Script_Extensions=Imperial_Aramaic}\p{Script_Extensions=Phoenician}\u{200F}]$/u;
const EN_DIGIT = /^[0-9\u{06F0}-\u{06F9}\u{00B2}\u{00B3}\u{00B9}\u{2070}\u{2074}-\u{2079}\u{2080}-\u{2089}\u{FF10}-\u{FF19}]$/u;
const AN_DIGIT = /^[\u{0600}-\u{0605}\u{0660}-\u{0669}\u{066B}\u{066C}\u{06DD}\u{08E2}\u{10D30}-\u{10D39}]$/u;
const ES_CHAR = /^[+\-\u{207A}\u{207B}\u{208A}\u{208B}\u{2212}\u{FB29}\u{FE62}\u{FE63}\u{FF0B}\u{FF0D}]$/u;
const ET_CHAR = /^[\p{Sc}#%\u{00B0}\u{00B1}\u{0609}\u{060A}\u{066A}\u{2030}-\u{2034}\u{212E}\u{2213}\u{FE5F}\u{FE69}\u{FE6A}\u{FF03}-\u{FF05}]$/u;
const CS_CHAR = /^[,./:\u{00A0}\u{060C}\u{202F}\u{2044}\u{FE50}\u{FE52}\u{FE55}\u{FF0C}\u{FF0E}\u{FF0F}\u{FF1A}]$/u;

function bidiClass(char: string): BidiClass {
  if (EN_DIGIT.test(char)) return "EN";
  if (AN_DIGIT.test(char)) return "AN";
  if (/^[\p{Mn}\p{Me}\u{200C}\u{200D}]$/u.test(char)) return "NSM";
  if (AL_SCRIPT.test(char) && /^[\p{L}\p{Mc}\u{061C}]$/u.test(char)) return "AL";
  if (R_SCRIPT.test(char) && /^[\p{L}\p{Mc}\p{Nd}\u{200F}]$/u.test(char)) return "R";
  if (ES_CHAR.test(char)) return "ES";
  if (ET_CHAR.test(char)) return "ET";
  if (CS_CHAR.test(char)) return "CS";
  if (/^[\p{L}\p{Mc}\p{Nd}\p{Nl}\u{200E}]$/u.test(char)) return "L";
  return "ON";
}

/** Resolved embedding level of every UTF-16 code unit of `text`. */
function bidiLevels(text: string, direction: "ltr" | "rtl"): number[] {
  const levels: number[] = [];
  for (const paragraph of text.split("\n")) {
    const chars = [...paragraph];
    const paragraphLevels = resolveParagraph(chars.map(bidiClass), direction);
    chars.forEach((char, index) => {
      for (let unit = 0; unit < char.length; unit += 1) levels.push(paragraphLevels[index]!);
    });
    levels.push(direction === "rtl" ? 1 : 0);
  }
  return levels;
}

function resolveParagraph(classes: BidiClass[], direction: "ltr" | "rtl"): number[] {
  const sos: BidiClass = direction === "rtl" ? "R" : "L";
  const types = [...classes];
  const n = types.length;
  // W1
  for (let i = 0; i < n; i += 1) if (types[i] === "NSM") types[i] = i === 0 ? sos : types[i - 1]!;
  const lastStrongBefore = (i: number): BidiClass => {
    for (let j = i - 1; j >= 0; j -= 1) {
      const type = types[j]!;
      if (type === "L" || type === "R" || type === "AL") return type;
    }
    return sos;
  };
  // W2, W3
  for (let i = 0; i < n; i += 1) if (types[i] === "EN" && lastStrongBefore(i) === "AL") types[i] = "AN";
  for (let i = 0; i < n; i += 1) if (types[i] === "AL") types[i] = "R";
  // W4
  for (let i = 1; i < n - 1; i += 1) {
    const before = types[i - 1];
    const after = types[i + 1];
    if (types[i] === "ES" && before === "EN" && after === "EN") types[i] = "EN";
    else if (types[i] === "CS" && before === after && (before === "EN" || before === "AN")) types[i] = before!;
  }
  // W5
  for (let i = 0; i < n; i += 1) {
    if (types[i] !== "ET") continue;
    let end = i;
    while (end < n && types[end] === "ET") end += 1;
    if ((i > 0 && types[i - 1] === "EN") || (end < n && types[end] === "EN")) types.fill("EN", i, end);
    i = end - 1;
  }
  // W6
  for (let i = 0; i < n; i += 1) if (types[i] === "ES" || types[i] === "ET" || types[i] === "CS") types[i] = "ON";
  // W7
  for (let i = 0; i < n; i += 1) if (types[i] === "EN" && lastStrongBefore(i) === "L") types[i] = "L";
  // N1, N2: numbers count as R next to neutrals.
  const strength = (type: BidiClass | undefined): "L" | "R" => (type === "L" ? "L" : "R");
  for (let i = 0; i < n; i += 1) {
    if (types[i] !== "ON") continue;
    let end = i;
    while (end < n && types[end] === "ON") end += 1;
    const before = i === 0 ? sos : strength(types[i - 1]);
    const after = end === n ? sos : strength(types[end]);
    types.fill(before === after ? before : sos, i, end);
    i = end - 1;
  }
  // I1, I2
  const base = direction === "rtl" ? 1 : 0;
  return types.map((type) => {
    if (base === 0) return type === "R" ? 1 : type === "EN" || type === "AN" ? 2 : 0;
    return type === "R" ? 1 : 2;
  });
}
