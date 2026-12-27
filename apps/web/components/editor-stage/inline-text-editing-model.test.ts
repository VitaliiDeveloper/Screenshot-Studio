// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { writeTextContent, type TextElement } from "@screenshot-studio/core/model";
import {
  deriveInlineTextStyle,
  draftHighlights,
  highlightSegments,
  inlineTextEditing,
  rangeColor,
} from "./inline-text-editing-model.js";

const element: TextElement = {
  id: "text", type: "text", x: 20, y: 30, width: 100, height: 40,
  rotation: 5, opacity: 0.8, locked: false, visible: true,
  content: "Text", fontFamily: "Inter", size: 18, weight: 400,
  lineHeight: 1.2, letterSpacing: 1, align: "right", color: "#123456",
};

describe("inline text editing model", () => {
  it("derives textarea geometry from owner-local projection and zoom", () => {
    expect(deriveInlineTextStyle({
      element,
      projection: { x: 100, y: 10, direction: "rtl" },
      baseX: -100,
      zoom: 2,
    })).toMatchObject({
      left: 40,
      top: 80,
      width: 200,
      height: 80,
      transform: "rotate(5deg)",
      transformOrigin: "top left",
      direction: "rtl",
      textAlign: "right",
    });
  });

  it("keeps the canvas's default font smoothing, so the draft keeps the rendered weight", () => {
    expect(deriveInlineTextStyle({
      element,
      projection: { x: 0, y: 0, direction: "ltr" },
      baseX: 0,
      zoom: 1,
    })).toMatchObject({ WebkitFontSmoothing: "auto", MozOsxFontSmoothing: "auto" });
  });
});

describe("inline highlight segments", () => {
  const red = "#FF5A5F";

  it("cuts the text at fragment edges, and gives plain text one segment", () => {
    expect(highlightSegments("Track every run", [{ start: 0, end: 5, color: red }, { start: 12, end: 15, color: red }])).toEqual([
      { text: "Track", color: red },
      { text: " every " },
      { text: "run", color: red },
    ]);
    expect(highlightSegments("Track", undefined)).toEqual([{ text: "Track" }]);
    expect(highlightSegments("", undefined)).toEqual([{ text: "" }]);
  });

  it("shows a highlight's colour only when it covers the whole selection", () => {
    const fragments = [{ start: 6, end: 15, color: red }];
    expect(rangeColor(fragments, { start: 12, end: 15 }, "#FFFFFF")).toBe(red);
    expect(rangeColor(fragments, { start: 0, end: 15 }, "#FFFFFF")).toBe("#FFFFFF");
    expect(rangeColor(undefined, { start: 0, end: 5 }, "#FFFFFF")).toBe("#FFFFFF");
  });
});

describe("inlineTextEditing", () => {
  const begin = { type: "begin", screenId: "hero", id: "headline", value: "Ship it" } as const;

  it("keeps the selected words with their editing session, so a new session starts with none", () => {
    const selected = inlineTextEditing(inlineTextEditing(null, begin), { type: "select", selection: { start: 0, end: 4 } });
    expect(inlineTextEditing(selected, { type: "value", value: "Ship it now" })).toMatchObject({ value: "Ship it now", selection: { start: 0, end: 4 } });
    expect(inlineTextEditing(selected, { type: "end" })).toBeNull();
    expect(inlineTextEditing(selected, begin)).toEqual({ screenId: "hero", id: "headline", value: "Ship it" });
    expect(inlineTextEditing(null, { type: "select", selection: { start: 0, end: 4 } })).toBeNull();
  });
});

describe("draftHighlights", () => {
  it("paints the highlights the commit will write for the typed text", () => {
    const highlighted = { ...element, content: "Track every run", fragments: [{ start: 0, end: 5, color: "#FFD60A" }, { start: 12, end: 15, color: "#FF5A5F" }] };
    for (const draft of ["Track every long run", "Now track every run", "Track run", "Track every", "Track every run"]) {
      const committed = structuredClone(highlighted);
      writeTextContent(committed, draft);
      expect(draftHighlights(highlighted, draft)).toEqual(committed.fragments);
    }
    expect(draftHighlights(element, "Typed")).toBeUndefined();
  });
});
