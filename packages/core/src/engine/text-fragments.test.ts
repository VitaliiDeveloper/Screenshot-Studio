// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import type { TextElement } from "@screenshot-studio/core/model";
import { elementToNodeConfig } from "./node-config.js";
import { fragmentColumns, lineSpans } from "./text-fragments.js";

const line = (text: string, lastInParagraph = false) => ({ text, width: text.length * 10, lastInParagraph });
// Ten units per UTF-16 code unit keeps expected columns readable.
const measure = (text: string) => text.length * 10;
const highlight = "#FFD60A";

describe("lineSpans", () => {
  it("maps wrapped lines back to content offsets across trimmed wrap spaces and newlines", () => {
    const content = "Track your  sleep\nand wake up";
    expect(lineSpans(content, [line("Track your"), line("sleep", true), line("and wake up", true)])).toEqual([
      { start: 0, end: 10 },
      { start: 12, end: 17 },
      { start: 18, end: 29 },
    ]);
  });

  it("keeps a repeated line in order and skips an empty paragraph", () => {
    const content = "go\n\ngo";
    expect(lineSpans(content, [line("go", true), line("", true), line("go", true)])).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 3 },
      { start: 4, end: 6 },
    ]);
  });

  it("returns null for a line it cannot locate instead of throwing", () => {
    expect(lineSpans("abc", [line("zzz", true), line("abc", true)])).toEqual([null, { start: 0, end: 3 }]);
  });
});

describe("fragmentColumns", () => {
  const lines = [line("Track your"), line("sleep tonight", true)];
  const spans = [{ start: 0, end: 10 }, { start: 11, end: 24 }];

  it("splits a fragment across a line break and offsets each piece by its line's alignment", () => {
    const fragments = [{ start: 6, end: 16, color: highlight }];
    expect(fragmentColumns(measure, lines, spans, [0, 25], fragments, "ltr")).toEqual([
      { line: 0, x0: 60, x1: 100, color: highlight },
      { line: 1, x0: 25, x1: 75, color: highlight },
    ]);
  });

  it("mirrors columns from the drawn right edge of an RTL line", () => {
    const fragments = [{ start: 11, end: 16, color: "#FF0000" }];
    expect(fragmentColumns(measure, lines, spans, [0, 7], fragments, "rtl")).toEqual([
      { line: 1, x0: 7 + 130 - 50, x1: 7 + 130, color: "#FF0000" },
    ]);
  });

  it("skips fragments in trimmed wrap spaces and lines it cannot locate", () => {
    expect(fragmentColumns(measure, lines, spans, [0, 0], [{ start: 10, end: 11, color: highlight }], "ltr")).toEqual([]);
    expect(fragmentColumns(measure, lines, [null, null], [0, 0], [{ start: 0, end: 24, color: highlight }], "ltr"))
      .toEqual([]);
  });
});

describe("elementToNodeConfig with fragments", () => {
  const text: TextElement = {
    id: "t1", type: "text", x: 10, y: 20, width: 300, height: 100,
    rotation: 0, opacity: 1, locked: false, visible: true,
    content: "Track your sleep", fontFamily: "Inter", size: 48, weight: 700,
    lineHeight: 1.1, letterSpacing: 2, align: "center", color: "#FFFFFF",
    shadow: { color: "#000000", blur: 8, offsetX: 2, offsetY: 4, opacity: 0.5 },
  };

  it("adds only a sceneFunc, so wrapping, Fit text and overflow measure the same node", () => {
    const plain = elementToNodeConfig(text, { direction: "rtl" });
    const highlighted = elementToNodeConfig({ ...text, fragments: [{ start: 11, end: 16, color: highlight }] }, { direction: "rtl" });
    const { sceneFunc, ...rest } = highlighted.config as Record<string, unknown>;
    expect(typeof sceneFunc).toBe("function");
    expect(rest).toEqual(plain.config);
    expect(highlighted.konva).toBe(plain.konva);
  });

  it("emits today's config with no sceneFunc key for text without fragments", () => {
    expect(Object.keys(elementToNodeConfig(text).config)).not.toContain("sceneFunc");
  });
});
