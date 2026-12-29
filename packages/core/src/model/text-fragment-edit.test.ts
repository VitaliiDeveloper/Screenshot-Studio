// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { fragmentPlacementReasons, snapFragmentRange } from "@screenshot-studio/core/validation";
import { parseProject } from "./index.js";
import type { TextFragment } from "./schema.js";
import { validProject } from "./schema-test-fixtures.js";
import { colorFragmentRange, sameHexColor } from "./text-fragment-edit.js";

const yellow = "#FFD60A";
const red = "#FF5A5F";
const at = (start: number, end: number, color = yellow) => ({ start, end, color });

describe("colorFragmentRange", () => {
  it("adds a highlight, and cuts the ones it overlaps back to its edges", () => {
    expect(colorFragmentRange(undefined, { start: 6, end: 11 }, yellow)).toEqual({ fragments: [at(6, 11)] });
    expect(colorFragmentRange([at(0, 15)], { start: 6, end: 11 }, red)).toEqual({ fragments: [at(0, 6), at(6, 11, red), at(11, 15)] });
    expect(colorFragmentRange([at(0, 5), at(8, 12, red)], { start: 3, end: 10 }, "#0A84FF"))
      .toEqual({ fragments: [at(0, 3), at(3, 10, "#0A84FF"), at(10, 12, red)] });
  });

  it("merges touching highlights of one colour, whatever the case, so colouring twice adds nothing", () => {
    expect(colorFragmentRange([at(6, 11)], { start: 6, end: 11 }, yellow)).toEqual({ fragments: [at(6, 11)] });
    expect(colorFragmentRange([at(0, 5)], { start: 5, end: 9 }, "#ffd60a")).toEqual({ fragments: [at(0, 9)] });
    expect(colorFragmentRange([at(0, 5), at(9, 12)], { start: 5, end: 9 }, yellow)).toEqual({ fragments: [at(0, 12)] });
  });

  it("clears a range with a null colour, and leaves no fragments when none is left", () => {
    expect(colorFragmentRange([at(0, 15)], { start: 6, end: 11 }, null)).toEqual({ fragments: [at(0, 6), at(11, 15)] });
    expect(colorFragmentRange([at(6, 11)], { start: 0, end: 15 }, null)).toEqual({ fragments: undefined });
    expect(colorFragmentRange(undefined, { start: 3, end: 3 }, yellow)).toEqual({ fragments: undefined });
  });

  it("refuses a ninth highlight", () => {
    const eight = Array.from({ length: 8 }, (_, index) => at(index * 2, index * 2 + 1, index % 2 ? red : yellow));
    expect(colorFragmentRange(eight, { start: 20, end: 22 }, "#0A84FF")).toEqual({ error: "A text layer holds at most 8 highlights" });
    expect(colorFragmentRange(eight, { start: 0, end: 1 }, "#0A84FF")).toHaveProperty("fragments");
  });

  it("refuses a range that ends before it starts, which would write overlapping highlights", () => {
    const error = { error: "A highlight range cannot end before it starts" };
    expect(colorFragmentRange([at(0, 15)], { start: 8, end: 3 }, red)).toEqual(error);
    expect(colorFragmentRange([at(0, 15)], { start: 8, end: 3 }, null)).toEqual(error);
  });
});

describe("sameHexColor", () => {
  it("compares short, long and alpha forms case-insensitively", () => {
    expect(sameHexColor("#fff", "#FFFFFF")).toBe(true);
    expect(sameHexColor("#ffffffff", "#FFF")).toBe(true);
    expect(sameHexColor("#FFFFFF80", "#FFFFFF")).toBe(false);
    expect(sameHexColor("#FFD60A", "#FF5A5F")).toBe(false);
  });
});

describe("colouring snapped selections", () => {
  it("gives random selections edges the rules accept, which colour into valid projects", () => {
    const alphabet = ["a", "b", " ", "م", "ر", "ح", "ـ", "ש", "ל", "1", "5", "%", ".", "\u{301}", "\u{1F680}", "\n"];
    let seed = 11;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const project = validProject();
    const element = project.layouts[0]!.screens[0]!.elements[0]!;
    for (let run = 0; run < 1500; run += 1) {
      const content = Array.from({ length: 1 + Math.floor(random() * 16) }, () => alphabet[Math.floor(random() * alphabet.length)]!).join("");
      const direction = random() < 0.5 ? "ltr" : "rtl";
      let fragments: TextFragment[] | undefined;
      for (let pick = 0; pick < 3; pick += 1) {
        const a = Math.floor(random() * (content.length + 1));
        const b = Math.floor(random() * (content.length + 1));
        const range = snapFragmentRange(content, direction, { start: Math.min(a, b), end: Math.max(a, b) });
        expect(range.start).toBeLessThanOrEqual(Math.min(a, b));
        expect(range.end).toBeGreaterThanOrEqual(Math.max(a, b));
        expect(fragmentPlacementReasons(content, direction, [{ ...range, color: yellow }])).toEqual([]);
        const next = colorFragmentRange(fragments, range, random() < 0.2 ? null : (random() < 0.5 ? yellow : red));
        if ("error" in next) continue;
        fragments = next.fragments;
      }
      if (content.trim() === "" || !fragments) continue;
      expect(fragmentPlacementReasons(content, direction, fragments)).toEqual([]);
      project.layouts[0]!.screens[0] = { ...project.layouts[0]!.screens[0]!, direction, elements: [{ ...element, content, fragments }] } as never;
      expect(() => parseProject(project)).not.toThrow();
    }
  });
});
