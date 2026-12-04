// SPDX-License-Identifier: Apache-2.0
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectLayoutIssues, type ProjectIssue } from "@screenshot-studio/core/validation";
import { editorStore } from "./editor-store.js";
import { patchText, project } from "./editor-store-test-fixtures.js";
import { missingGlyphsFix } from "./editor-issues.js";
import { applyMissingGlyphsFix } from "./editor-glyph-fix.js";

vi.mock("./mutate-and-save.js", () => ({ mutateAndSave: (mutate: () => void) => mutate() }));

const headline = (screenIndex = 0) => {
  const element = editorStore.getState().project!.layouts[0]!.screens[screenIndex]!.elements[0]!;
  if (element.type !== "text") throw new Error("expected the headline text layer");
  return element;
};

function glyphIssue() {
  const issue = collectLayoutIssues(editorStore.getState().project!, "default").find(
    (candidate): candidate is Extract<ProjectIssue, { kind: "missing-glyphs" }> => candidate.kind === "missing-glyphs",
  );
  if (!issue) throw new Error("expected a missing-glyphs issue");
  return issue;
}

describe("applyMissingGlyphsFix", () => {
  beforeEach(() => {
    const base = project();
    const [hero, second] = base.layouts[0]!.screens;
    const text = { ...hero!.elements[0]!, fontFamily: "Screenshot Studio Sans", content: "Привіт" };
    editorStore.setState({ project: null, activeScreenId: null, selectedItems: [], applyScopeChoice: null });
    editorStore.getState().load({
      ...base,
      layouts: [{
        ...base.layouts[0]!,
        screens: [{ ...hero!, elements: [text] }, { ...second!, elements: [{ ...text }] }],
      }],
    });
  });

  it("sets the chosen font on that screen only, as one undo step separate from typing", () => {
    patchText("headline", { content: "Привіт!" }, "hero");
    patchText("headline", { content: "Привіт!!" }, "hero");
    const issue = glyphIssue();
    const fix = missingGlyphsFix(editorStore.getState().project!, issue)!;
    expect(fix).toMatchObject({ family: "Screenshot Studio Display", weight: 400 });

    applyMissingGlyphsFix(issue.screenId, issue.elementId, fix);
    expect(headline()).toMatchObject({ fontFamily: "Screenshot Studio Display", weight: 400, content: "Привіт!!" });
    expect(headline(1)).toMatchObject({ fontFamily: "Screenshot Studio Sans" });
    expect(editorStore.getState().historyPast).toHaveLength(2);
    expect(collectLayoutIssues(editorStore.getState().project!, "default")
      .filter((candidate) => candidate.kind === "missing-glyphs" && candidate.screenId === "hero")).toEqual([]);

    editorStore.getState().undo();
    expect(headline()).toMatchObject({ fontFamily: "Screenshot Studio Sans", content: "Привіт!!" });
    editorStore.getState().redo();
    expect(headline()).toMatchObject({ fontFamily: "Screenshot Studio Display", weight: 400 });
  });
});
