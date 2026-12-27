// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { parseProject, type TextElement, type TextFragment } from "./index.js";
import { validProject } from "./schema-test-fixtures.js";
import { remapFragments, writeTextContent } from "./text-fragment-remap.js";

const yellow = "#FFD60A";
const red = "#FF5A5F";
const at = (start: number, end: number, color = yellow): TextFragment => ({ start, end, color });

/** The highlighted text of each fragment, which is what a remap must preserve. */
function covered(content: string, fragments: readonly TextFragment[] | undefined): string[] {
  return (fragments ?? []).map(({ start, end }) => content.slice(start, end));
}

function parsesWith(content: string, fragments: readonly TextFragment[] | undefined): void {
  const project = validProject();
  const text = project.layouts[0]!.screens[0]!.elements[0]!;
  project.layouts[0]!.screens[0]!.elements = [{ ...text, content, ...(fragments ? { fragments } : {}) }] as never;
  expect(() => parseProject(project)).not.toThrow();
}

const cases: Array<[string, string, string, TextFragment[], string[]]> = [
  ["keeps identical text", "Track your sleep", "Track your sleep", [at(11, 16)], ["sleep"]],
  ["shifts a fragment after an earlier edit", "Track your sleep", "Now track your sleep", [at(11, 16)], ["sleep"]],
  ["keeps a fragment before a later edit", "Track your sleep", "Track your sleep tonight", [at(11, 16)], ["sleep"]],
  ["keeps an insertion at the start edge outside", "Track your sleep", "Track your deep sleep", [at(11, 16)], ["sleep"]],
  ["keeps an insertion at the end edge outside", "Track your sleep", "Track your sleeps", [at(11, 16)], ["sleep"]],
  ["grows over an insertion inside", "Track your sleep", "Track your sleeep", [at(11, 16)], ["sleeep"]],
  ["shrinks over a deletion inside", "Track your sleep", "Track yo sleep", [at(6, 16)], ["yo sleep"]],
  ["moves onto a replacement of its whole text", "Track your sleep", "Track your rest", [at(11, 16)], ["rest"]],
  ["covers a replacement inside it", "Track your sleep", "Track your sleek", [at(11, 16)], ["sleek"]],
  ["keeps an insertion between adjacent fragments outside both", "redgreen", "red-green", [at(0, 3), at(3, 8, red)], ["red", "green"]],
  ["drops a fragment whose whole text is deleted", "Track your sleep", "Track your ", [at(11, 16)], []],
  ["drops a fragment an edit cuts through", "abcdef", "abXef", [at(1, 3), at(4, 6, red)], ["ef"]],
  ["drops a fragment a rewrite shares one letter with", "Track your sleep", "Mehr Schlaf: 1 Tipp", [at(11, 16)], []],
  ["drops every fragment when the text is cleared", "Track your sleep", "", [at(0, 5), at(11, 16)], []],
  ["grows over a combining mark added after its last letter", "Cafe now", "Cafe\u{301} now", [at(0, 4)], ["Cafe\u{301}"]],
  ["keeps an emoji whole when only its low surrogate changes", "Go \u{1F600} now", "Go \u{1F601} now", [at(3, 5), at(6, 9, red)], ["\u{1F601}", "now"]],
  ["keeps an emoji whole when only its high surrogate changes", "x\u{1F600}y", "x\u{1FA00}y", [at(0, 1), at(3, 4, red)], ["x", "y"]],
];

describe("remapFragments", () => {
  it.each(cases)("%s", (_name, before, after, fragments, expected) => {
    const remapped = remapFragments(before, after, fragments);
    expect(covered(after, remapped)).toEqual(expected);
    if (expected.length === 0) expect(remapped).toBeUndefined();
    parsesWith(after, remapped);
  });

  it("keeps the colour of each surviving fragment and never returns the input objects", () => {
    const fragments = [at(0, 3), at(3, 8, red)];
    const remapped = remapFragments("redgreen", "red-green", fragments)!;
    expect(remapped).toEqual([at(0, 3), at(4, 9, red)]);
    expect(remapped[0]).not.toBe(fragments[0]);
  });

  // Intentional limit: the common prefix is matched first, so deleting either copy of repeated text
  // keeps the first copy's fragment even when the surviving text was the second copy.
  it("keeps the first copy's fragment when an edit removes one of two repeated runs", () => {
    const blue = "#0A84FF";
    expect(remapFragments("abab", "ab", [at(0, 2, red), at(2, 4, blue)])).toEqual([at(0, 2, red)]);
    expect(remapFragments("Pro Pro", "Pro", [at(0, 3, red), at(4, 7, blue)])).toEqual([at(0, 3, red)]);
  });

  it("shifts eight fragments after an edit at the start", () => {
    const before = "a b c d e f g h";
    const fragments = Array.from({ length: 8 }, (_, index) => at(index * 2, index * 2 + 1));
    const remapped = remapFragments(before, `Now ${before}`, fragments);
    expect(covered(`Now ${before}`, remapped)).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
  });
});

describe("writeTextContent", () => {
  const text = (fragments?: TextFragment[]): TextElement => ({
    id: "copy", type: "text", x: 0, y: 0, width: 300, height: 80, rotation: 0, opacity: 1, locked: false,
    visible: true, content: "Track your sleep", fontFamily: "Inter", size: 40, weight: 700, lineHeight: 1.2,
    letterSpacing: 0, align: "left", color: "#FFFFFF", ...(fragments ? { fragments } : {}),
  });

  it("remaps fragments with the content and removes the key when none survive", () => {
    const element = text([at(11, 16)]);
    writeTextContent(element, "Track your deep sleep");
    expect(element).toMatchObject({ content: "Track your deep sleep", fragments: [at(16, 21)] });
    writeTextContent(element, "Rest");
    expect(element.content).toBe("Rest");
    expect(element).not.toHaveProperty("fragments");
  });

  it("leaves an element without fragments without the key", () => {
    const element = text();
    writeTextContent(element, "Sleep better");
    expect(element).not.toHaveProperty("fragments");
  });
});
