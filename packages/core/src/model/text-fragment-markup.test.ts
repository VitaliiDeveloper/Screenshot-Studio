// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { parseProject, type TextElement, type TextFragment } from "./index.js";
import { validProject } from "./schema-test-fixtures.js";
import {
  colorMarkupRanges,
  markupPalette,
  parseFragmentMarkup,
  sameMarkupText,
  serializeFragmentMarkup,
  writeMarkupText,
} from "./text-fragment-markup.js";

const yellow = "#FFD60A";
const red = "#FF5A5F";
const blue = "#0A84FF";
const at = (start: number, end: number, color = yellow): TextFragment => ({ start, end, color });

function parsesWith(content: string, fragments: readonly TextFragment[] | undefined): void {
  const project = validProject();
  const text = project.layouts[0]!.screens[0]!.elements[0]!;
  project.layouts[0]!.screens[0]!.elements = [{ ...text, content, ...(fragments ? { fragments } : {}) }] as never;
  expect(() => parseProject(project)).not.toThrow();
}

describe("serializeFragmentMarkup", () => {
  it("brackets each fragment and escapes literal brackets and backslashes everywhere", () => {
    expect(serializeFragmentMarkup("Track your sleep")).toBe("Track your sleep");
    expect(serializeFragmentMarkup("Track your sleep", [at(11, 16)])).toBe("Track your [sleep]");
    expect(serializeFragmentMarkup("[NEW] sleep a\\b", [at(0, 5), at(6, 11, red)])).toBe("[\\[NEW\\]] [sleep] a\\\\b");
    expect(serializeFragmentMarkup("redgreen", [at(0, 3), at(3, 8, red)])).toBe("[red][green]");
  });
});

describe("parseFragmentMarkup", () => {
  it.each([
    ["plain text", "Track your sleep", "Track your sleep", []],
    ["one highlight", "Track your [sleep]", "Track your sleep", [{ start: 11, end: 16 }]],
    ["escaped brackets around a highlight", "\\[NEW\\] [sleep]", "[NEW] sleep", [{ start: 6, end: 11 }]],
    ["an escaped backslash before a highlight", "a\\\\[b]", "a\\b", [{ start: 2, end: 3 }]],
    ["a backslash before another character, kept as written", "C:\\path [now]", "C:\\path now", [{ start: 8, end: 11 }]],
    ["a trailing backslash", "now\\", "now\\", []],
    ["adjacent highlights", "[red][green]", "redgreen", [{ start: 0, end: 3 }, { start: 3, end: 8 }]],
    ["a whole emoji", "Go [\u{1F600}] now", "Go \u{1F600} now", [{ start: 3, end: 5 }]],
    ["right-to-left text", "עקבו אחר [השינה]", "עקבו אחר השינה", [{ start: 9, end: 14 }]],
  ])("reads %s", (_name, markup, content, ranges) => {
    expect(parseFragmentMarkup(markup)).toEqual({ content, ranges });
  });

  it.each([
    ["an unclosed bracket", "Track [sleep", '"[" at character 7 is never closed'],
    ["a stray closing bracket", "Track] sleep", '"]" at character 6 closes no highlight'],
    ["nested highlights", "[a [b]]", '"[" at character 4 opens a highlight inside another'],
    ["an empty highlight", "Track [] sleep", 'empty highlight "[]" at character 7'],
    ["more than eight highlights", "[a][b][c][d][e][f][g][h][i]", "9 highlights; a text layer holds at most 8"],
    ["an edge inside a surrogate pair", "\u{D83D}[\u{DE00}]", "a highlight edge splits a character"],
    ["a stray bracket after an emoji, counted as one character", "\u{1F600} ]", '"]" at character 3 closes no highlight'],
    ["an unclosed bracket after an emoji", "\u{1F600}\u{1F600}[a", '"[" at character 3 is never closed'],
  ])("refuses %s", (_name, markup, error) => {
    const parsed = parseFragmentMarkup(markup);
    expect(parsed).toHaveProperty("error");
    expect((parsed as { error: string }).error).toContain(error);
  });

  it("round-trips random markup into ranges the project rules accept", () => {
    const alphabet = ["a", " ", "[", "]", "\\", "é", "\u{301}", "\u{1F600}", "ש", "\n"];
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    let accepted = 0;
    for (let run = 0; run < 3000; run += 1) {
      const markup = Array.from({ length: 1 + Math.floor(random() * 14) }, () => alphabet[Math.floor(random() * alphabet.length)]!).join("");
      const parsed = parseFragmentMarkup(markup);
      if ("error" in parsed) continue;
      accepted += 1;
      const fragments = colorMarkupRanges(parsed.ranges, [yellow]);
      parsesWith(parsed.content, fragments);
      expect(parseFragmentMarkup(serializeFragmentMarkup(parsed.content, fragments))).toEqual(parsed);
    }
    expect(accepted).toBeGreaterThan(500);
  });
});

describe("markup colours", () => {
  it("takes each position's colour from the first layer that has a highlight there", () => {
    expect(markupPalette([at(0, 1, red)], [at(0, 1), at(2, 3, blue)])).toEqual([red, blue]);
    expect(markupPalette(undefined, [at(0, 1), at(2, 3, blue)])).toEqual([yellow, blue]);
    expect(markupPalette(undefined, undefined)).toEqual([]);
  });

  it("gives highlights past the palette its last colour, and none to markup without highlights", () => {
    const ranges = [{ start: 0, end: 1 }, { start: 2, end: 3 }, { start: 4, end: 5 }];
    expect(colorMarkupRanges(ranges, [red, blue])).toEqual([at(0, 1, red), at(2, 3, blue), at(4, 5, blue)]);
    expect(colorMarkupRanges([], [red])).toBeUndefined();
    expect(() => colorMarkupRanges(ranges, [])).toThrow("at least one colour");
  });

  it("swaps the colours of two highlights a translation reorders", () => {
    const parsed = parseFragmentMarkup("[Schlaf] und [Lauf]") as { ranges: { start: number; end: number }[] };
    // The source "Track your [run] and [sleep]" had run red and sleep blue.
    expect(colorMarkupRanges(parsed.ranges, markupPalette([at(11, 14, red), at(19, 24, blue)])))
      .toEqual([at(0, 6, red), at(11, 15, blue)]);
  });
});

describe("writeMarkupText", () => {
  const text = (fragments?: TextFragment[]): TextElement => ({
    id: "copy", type: "text", x: 0, y: 0, width: 300, height: 80, rotation: 0, opacity: 1, locked: false,
    visible: true, content: "Track your sleep", fontFamily: "Inter", size: 40, weight: 700, lineHeight: 1.2,
    letterSpacing: 0, align: "left", color: "#FFFFFF", ...(fragments ? { fragments } : {}),
  });

  it("replaces the fragments instead of remapping them, and removes the key without highlights", () => {
    const element = text([at(11, 16)]);
    writeMarkupText(element, "Track your deep sleep", [at(0, 5, red)]);
    expect(element).toMatchObject({ content: "Track your deep sleep", fragments: [at(0, 5, red)] });
    writeMarkupText(element, "Rest", undefined);
    expect(element).not.toHaveProperty("fragments");
  });

  it("compares text, ranges and colours", () => {
    const element = text([at(11, 16)]);
    expect(sameMarkupText(element, "Track your sleep", [at(11, 16)])).toBe(true);
    expect(sameMarkupText(element, "Track your sleep", [at(11, 16, red)])).toBe(false);
    expect(sameMarkupText(element, "Track your sleep", undefined)).toBe(false);
    expect(sameMarkupText(text(), "Track your sleep", undefined)).toBe(true);
  });
});
