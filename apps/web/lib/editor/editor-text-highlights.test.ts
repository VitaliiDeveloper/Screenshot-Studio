// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TextElement } from "@screenshot-studio/core/model";
import { applyElementPatchToScope } from "./editor-apply-to.js";
import { editorStore } from "./editor-store.js";
import { iphone65Target, project } from "./editor-store-test-fixtures.js";
import { colorTextRange, removeTextHighlight, type TextHighlightRequest } from "./editor-text-highlights.js";

vi.mock("./mutate-and-save.js", () => ({
  mutateAndSave: (mutate: () => void) => mutate(),
  mutateAndScheduleSave: (mutate: () => void) => mutate(),
}));

const yellow = "#FFD60A";
const red = "#FF5A5F";
const content = "Track every run";

function headline(screenIndex = 0): TextElement {
  return editorStore.getState().project!.layouts[0]!.screens[screenIndex]!.elements[0]! as TextElement;
}

function request(range: { start: number; end: number }, color: string | null, extra: Partial<TextHighlightRequest> = {}): TextHighlightRequest {
  return { screenId: "hero", elementId: "headline", content, range, color, scope: "screen", ...extra };
}

beforeEach(() => {
  const seeded = project();
  (seeded.layouts[0]!.screens[0]!.elements[0] as TextElement).content = content;
  editorStore.setState({ project: null, activeScreenId: null, selectedItems: [], applyScopeChoice: null });
  editorStore.getState().load(seeded);
});

describe("colorTextRange", () => {
  it("keeps every picker report for one range in one undo step, and a new range in the next", () => {
    colorTextRange(request({ start: 12, end: 15 }, "#ff0000"));
    colorTextRange(request({ start: 12, end: 15 }, red));
    expect(headline().fragments).toEqual([{ start: 12, end: 15, color: red }]);
    colorTextRange(request({ start: 0, end: 5 }, yellow));
    expect(headline().fragments).toEqual([{ start: 0, end: 5, color: yellow }, { start: 12, end: 15, color: red }]);
    expect(editorStore.getState().historyPast).toHaveLength(2);

    editorStore.getState().undo();
    expect(headline().fragments).toEqual([{ start: 12, end: 15, color: red }]);
    editorStore.getState().undo();
    expect(headline()).not.toHaveProperty("fragments");
    editorStore.getState().redo();
    expect(headline().fragments).toEqual([{ start: 12, end: 15, color: red }]);
  });

  it("clears a range given the layer's own colour in any case, and refuses a ninth highlight", () => {
    colorTextRange(request({ start: 0, end: 15 }, yellow));
    colorTextRange(request({ start: 6, end: 11 }, "#ffffff"));
    expect(headline().fragments).toEqual([{ start: 0, end: 6, color: yellow }, { start: 11, end: 15, color: yellow }]);

    editorStore.getState().endHistoryGroup();
    const eight = Array.from({ length: 8 }, (_, index) => ({ start: index, end: index + 1, color: index % 2 ? red : yellow }));
    editorStore.getState().setTextFragments([{ screenId: "hero", elementId: "headline", fragments: eight }], null);
    const steps = editorStore.getState().historyPast.length;
    expect(colorTextRange(request({ start: 12, end: 15 }, "#0A84FF"))).toBe("A text layer holds at most 8 highlights");
    expect(headline().fragments).toEqual(eight);
    expect(editorStore.getState().historyPast).toHaveLength(steps);
  });

  it("snaps the range to edges the canvas can place, and ignores a request for text that changed", () => {
    colorTextRange(request({ start: 7, end: 9 }, red, { content: "Track every run!" }));
    expect(headline()).not.toHaveProperty("fragments");
    editorStore.getState().patchElement({ id: "headline", type: "text", patch: { content: "Go \u{1F680} now" }, screenId: "hero" });
    editorStore.getState().endHistoryGroup();
    colorTextRange(request({ start: 4, end: 5 }, red, { content: "Go \u{1F680} now" }));
    expect(headline().fragments).toEqual([{ start: 3, end: 5, color: red }]);
  });

  it("writes every size in scope that holds the same text, and skips one whose text differs", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const screens = () => editorStore.getState().project!.layouts[0]!.screens;
    const variantIndex = screens().findIndex((screen) => screen.variantOf === "hero");
    colorTextRange(request({ start: 12, end: 15 }, red, { scope: "family" }));
    expect(headline(variantIndex).fragments).toEqual([{ start: 12, end: 15, color: red }]);

    const variant = screens()[variantIndex]!;
    editorStore.getState().patchElement({ id: variant.elements[0]!.id, type: "text", patch: { content: "Track every ride" }, screenId: variant.id });
    editorStore.getState().endHistoryGroup();
    colorTextRange(request({ start: 0, end: 5 }, yellow, { scope: "family" }));
    expect(headline().fragments).toEqual([{ start: 0, end: 5, color: yellow }, { start: 12, end: 15, color: red }]);
    // The variant keeps only its own highlight, which followed the edit from "run" to "ride".
    expect(headline(variantIndex)).toMatchObject({ content: "Track every ride", fragments: [{ start: 12, end: 16, color: red }] });
  });
});

describe("highlighting after typing", () => {
  it("commits the typed text with its highlights moved, then adds the new one as a second undo step", () => {
    colorTextRange(request({ start: 12, end: 15 }, red));
    editorStore.getState().endHistoryGroup();
    // A press on Color first commits the inline editor's text through the stage's own call.
    const typed = "Track every long run";
    applyElementPatchToScope({ id: "headline", type: "text", patch: { content: typed }, screenId: "hero", scope: "screen" });
    expect(headline()).toMatchObject({ content: typed, fragments: [{ start: 17, end: 20, color: red }] });

    colorTextRange(request({ start: 0, end: 5 }, yellow, { content: typed }));
    expect(headline().fragments).toEqual([{ start: 0, end: 5, color: yellow }, { start: 17, end: 20, color: red }]);
    editorStore.getState().undo();
    expect(headline()).toMatchObject({ content: typed, fragments: [{ start: 17, end: 20, color: red }] });
    editorStore.getState().undo();
    expect(headline()).toMatchObject({ content, fragments: [{ start: 12, end: 15, color: red }] });
  });
});

describe("removeTextHighlight", () => {
  it("removes one highlight as its own undo step, apart from the picker step before it", () => {
    colorTextRange(request({ start: 0, end: 5 }, yellow));
    colorTextRange(request({ start: 12, end: 15 }, red));
    removeTextHighlight({ screenId: "hero", elementId: "headline", content, range: { start: 0, end: 5 }, scope: "screen" });
    expect(headline().fragments).toEqual([{ start: 12, end: 15, color: red }]);
    editorStore.getState().undo();
    expect(headline().fragments).toEqual([{ start: 0, end: 5, color: yellow }, { start: 12, end: 15, color: red }]);
  });

  it("removes exactly the highlight, without snapping it into the highlight beside it", () => {
    // An agent can write an edge the canvas cannot place exactly, here inside "é" (e and a combining accent).
    const accented = "Cafe\u{301} open";
    const seeded = project();
    Object.assign(seeded.layouts[0]!.screens[0]!.elements[0]!, {
      content: accented,
      fragments: [{ start: 0, end: 4, color: yellow }, { start: 4, end: 10, color: red }],
    });
    editorStore.getState().load(seeded);
    removeTextHighlight({ screenId: "hero", elementId: "headline", content: accented, range: { start: 0, end: 4 }, scope: "screen" });
    expect(headline().fragments).toEqual([{ start: 4, end: 10, color: red }]);
  });

  it("removes the same highlight on a counterpart whose writing direction would snap it wider", () => {
    colorTextRange(request({ start: 0, end: 5 }, yellow, { scope: "family" }));
    editorStore.getState().endHistoryGroup();
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const variantIndex = editorStore.getState().project!.layouts[0]!.screens.findIndex((screen) => screen.variantOf === "hero");
    colorTextRange(request({ start: 12, end: 15 }, red, { scope: "family" }));
    const rtl = structuredClone(editorStore.getState().project!);
    // In right-to-left copy the Latin words form one run, which snapping would grow "run" to.
    rtl.layouts[0]!.screens[variantIndex]!.direction = "rtl";
    editorStore.setState({ project: rtl });

    removeTextHighlight({ screenId: "hero", elementId: "headline", content, range: { start: 12, end: 15 }, scope: "family" });
    expect(headline().fragments).toEqual([{ start: 0, end: 5, color: yellow }]);
    expect(headline(variantIndex).fragments).toEqual([{ start: 0, end: 5, color: yellow }]);
  });

  it("removes a highlight from a text layer inside a group", () => {
    const seeded = project();
    const child = { ...structuredClone(seeded.layouts[0]!.screens[0]!.elements[0]!), id: "nested", content, fragments: [{ start: 12, end: 15, color: red }] } as TextElement;
    seeded.layouts[0]!.screens[0]!.elements.push({
      id: "hero-group", type: "group", x: 0, y: 0, width: 580, height: 200,
      rotation: 0, opacity: 1, locked: false, visible: true, children: [child],
    });
    editorStore.getState().load(seeded);
    removeTextHighlight({ screenId: "hero", elementId: "nested", content, range: { start: 12, end: 15 }, scope: "screen" });
    const group = editorStore.getState().project!.layouts[0]!.screens[0]!.elements.find((element) => element.id === "hero-group");
    expect(group?.type === "group" ? group.children[0] : undefined).not.toHaveProperty("fragments");
  });

  it("writes the edited layer even when it is locked, as other Layer tab edits do, and skips a locked counterpart", () => {
    const seeded = project();
    Object.assign(seeded.layouts[0]!.screens[0]!.elements[0]!, { content, locked: true, fragments: [{ start: 12, end: 15, color: red }] });
    editorStore.getState().load(seeded);
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const variantIndex = editorStore.getState().project!.layouts[0]!.screens.findIndex((screen) => screen.variantOf === "hero");
    expect(headline(variantIndex)).toMatchObject({ locked: true, fragments: [{ start: 12, end: 15, color: red }] });

    removeTextHighlight({ screenId: "hero", elementId: "headline", content, range: { start: 12, end: 15 }, scope: "family" });
    expect(headline().fragments).toBeUndefined();
    expect(headline(variantIndex).fragments).toEqual([{ start: 12, end: 15, color: red }]);
  });
});
