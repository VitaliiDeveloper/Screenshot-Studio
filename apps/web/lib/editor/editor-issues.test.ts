// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  createImageElement,
  createScreenshotElement,
  createShapeElement,
  createTextElement,
  parseProject,
  type Element,
} from "@screenshot-studio/core/model";
import { collectLayoutIssues, type ProjectIssue } from "@screenshot-studio/core/validation";
import {
  countIssues,
  issueRowCopy,
  issuesFooterNote,
  issueSummary,
  missingGlyphsFix,
  missingProjectImages,
  textSizeStatus,
} from "./editor-issues";

function screen(id: string, name: string, locale: string, elements: Element[] = []) {
  return {
    id,
    name,
    platform: "apple",
    device: "iphone",
    locale,
    artboard: { width: 1206, height: 2622 },
    background: { type: "solid", color: "#101827" },
    elements,
  };
}

const project = parseProject({
  meta: { name: "T", schemaVersion: 1 },
  fonts: [],
  preferredExportLayoutId: "default",
  layouts: [{
    id: "default",
    name: "Default",
    mode: "isolated",
    screens: [
      screen("hero", "Hero", "en", [{ ...createTextElement({}), id: "title", name: "Headline" }]),
      screen("details", "Stay Organized", "en"),
      screen("hero-de", "Hero", "de"),
    ],
  }],
});

describe("editor issues copy", () => {
  const issues = collectLayoutIssues(project, "default", { textOverflows: () => true });

  it("summarizes blockers and warnings", () => {
    expect(countIssues(issues)).toEqual({ blockers: 1, warnings: 1 });
    expect(issueSummary({ blockers: 3, warnings: 1 })).toBe("3 blockers · 1 warning");
    expect(issueSummary({ blockers: 0, warnings: 2 })).toBe("2 warnings");
    expect(issueSummary({ blockers: 0, warnings: 0 })).toBe("No issues");
  });

  it("names the screen, scope, and fix for each issue", () => {
    const [missing, overflow] = issues.map((issue) => issueRowCopy(project, issue));

    expect(missing).toEqual({
      title: "Screen missing in locale de",
      detail: expect.stringMatching(/^Stay Organized · iPhone/),
      fixLabel: "Create from en",
    });
    expect(overflow).toEqual({
      title: "Text overflows its layer box",
      detail: expect.stringMatching(/^Headline · Hero · iPhone.* · en$/),
      fixLabel: "Fit text",
    });
  });

  it("names the sizes of a screen that differs from its connected strip", () => {
    expect(issueRowCopy(project, {
      kind: "unequal-connected-artboard",
      id: "unequal-connected-artboard:hero",
      level: "warning",
      layoutId: "default",
      screenId: "hero",
      elementId: null,
      stripArtboard: { width: 100, height: 200 },
    })).toEqual({
      title: "Screen size differs from its connected strip",
      detail: expect.stringMatching(/^Hero · \d+×\d+, strip 100×200 · iPhone/),
      fixLabel: "Match strip",
    });
  });

  it("names an exact size without visible layers and offers only Go to", () => {
    expect(issueRowCopy(project, {
      kind: "empty-variant",
      id: "empty-variant:hero",
      level: "warning",
      layoutId: "default",
      screenId: "hero",
      elementId: null,
      rootScreenId: "hero",
    })).toEqual({
      title: "Screen has no visible layers on this size",
      detail: expect.stringMatching(/^Hero · iPhone/),
      fixLabel: null,
    });
  });

  it("explains a 1:1 screenshot issue and offers only Go to", () => {
    expect(issueRowCopy(project, {
      kind: "native-placement",
      id: "native-placement:hero:title",
      level: "blocker",
      layoutId: "default",
      screenId: "hero",
      elementId: "title",
      reasons: ["fractional-position", "covered"],
    })).toEqual({
      title: "1:1 screenshot cannot be exported pixel-exact: its position is not on whole pixels; another layer is drawn over it",
      detail: expect.stringMatching(/^Headline · Hero · iPhone/),
      fixLabel: null,
    });
  });

  it("explains a highlight the renderer cannot place and offers only Go to", () => {
    expect(issueRowCopy(project, {
      kind: "fragment-placement",
      id: "fragment-placement:hero:title",
      level: "blocker",
      layoutId: "default",
      screenId: "hero",
      elementId: "title",
      reasons: ["mixed-direction"],
    })).toEqual({
      title: "Highlight cannot be placed exactly: an edge falls inside text of the other writing direction",
      detail: expect.stringMatching(/^Headline · Hero · iPhone/),
      fixLabel: null,
    });
  });

  it("explains highlights a counterpart has and this layer lacks, offering only Go to", () => {
    expect(issueRowCopy(project, {
      kind: "missing-highlights",
      id: "missing-highlights:hero:title",
      level: "warning",
      layoutId: "default",
      screenId: "hero",
      elementId: "title",
      relation: "base-locale",
      counterpartScreenId: "hero-en",
      counterpartElementId: "title-en",
      counterpartLocale: "en",
      counterpartHighlights: 2,
    })).toEqual({
      title: "Text has no highlights, but the en text it pairs with has 2 highlights",
      detail: expect.stringMatching(/^Headline · Hero · iPhone/),
      fixLabel: null,
    });
  });

  it("explains glyphs a built-in font lacks and offers only Go to once the text is covered", () => {
    expect(issueRowCopy(project, {
      kind: "missing-glyphs",
      id: "missing-glyphs:hero:title",
      level: "warning",
      layoutId: "default",
      screenId: "hero",
      elementId: "title",
      fontFamily: "Screenshot Studio Sans",
      weight: 400,
      characters: ["한", "국"],
      missingCount: 2,
      scripts: ["Korean Hangul"],
      recommendedFamily: "Noto Sans KR",
      recommendedFamilyRegistered: false,
    })).toEqual({
      title: "Studio Sans · Regular has no glyphs for \"한국\" (Korean Hangul), which would render in a machine-dependent system font; register Noto Sans KR for this locale",
      detail: expect.stringMatching(/^Headline · Hero · iPhone/),
      fixLabel: null,
    });
  });

  it("names an unnamed text layer by its text, as the layers tree does", () => {
    const overflow = issues.find((issue): issue is Extract<ProjectIssue, { kind: "text-overflow" }> =>
      issue.kind === "text-overflow"
    )!;
    const unnamed = parseProject({
      ...project,
      layouts: [{
        ...project.layouts[0]!,
        screens: project.layouts[0]!.screens.map((candidate) => candidate.id === "hero"
          ? { ...candidate, elements: [{ ...createTextElement({}), id: "title", content: "Fast,\nreliable shipping" }] }
          : candidate),
      }],
    });
    expect(issueRowCopy(unnamed, overflow)?.detail).toMatch(/^Fast, reliable shipping · Hero · iPhone/);
  });

  it("drops an issue whose target no longer exists", () => {
    const overflow = issues.find((issue): issue is Extract<ProjectIssue, { kind: "text-overflow" }> =>
      issue.kind === "text-overflow"
    )!;
    expect(issueRowCopy(project, { ...overflow, elementId: "gone" })).toBeNull();
  });
});

describe("missing-image issues", () => {
  const media = parseProject({
    meta: { name: "M", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens: [
        {
          ...screen("hero", "Hero", "en", [
            { ...createScreenshotElement({ assetUrl: "assets/gone.png" }), id: "shot", name: "App screen" },
            { ...createImageElement({ assetUrl: "assets/hidden.png" }), id: "hidden", visible: false },
          ]),
          background: { type: "image", assetUrl: "assets/gone-bg.png", fit: "cover", color: "#000000" },
        },
      ],
    }, {
      id: "second",
      name: "Second",
      mode: "isolated",
      screens: [screen("other", "Other", "en", [
        { ...createImageElement({ assetUrl: "assets/gone.png" }), id: "again" },
      ])],
    }],
  });
  const images = new Map([["assets/kept.png", {} as HTMLImageElement]]);
  const issues = collectLayoutIssues(media, "default", { imageMissing: (assetUrl) => !images.has(assetUrl) });

  it("names the file, the layer or background, and Replace", () => {
    expect(issues.map((issue) => issueRowCopy(media, issue))).toEqual([
      {
        title: "Image missing from the project folder",
        detail: expect.stringMatching(/^assets\/gone-bg\.png · Background · Hero · iPhone/),
        fixLabel: "Replace",
      },
      {
        title: "Image missing from the project folder",
        detail: expect.stringMatching(/^assets\/gone\.png · App screen · Hero · iPhone/),
        fixLabel: "Replace",
      },
    ]);
  });

  it("lists each missing project image once across layouts for project readiness", () => {
    expect(missingProjectImages(media, images)).toEqual(["assets/gone-bg.png", "assets/gone.png"]);
  });
});

describe("textSizeStatus", () => {
  function variant(id: string, storeTargetId: string, elements: Element[]) {
    return {
      ...screen(id, "Hero", "en", elements),
      artboard: { width: 1320, height: 2868 },
      variantOf: "hero",
      storeTargetId,
    };
  }
  const title = (id: string, visible = true) => ({ ...createTextElement({}), id, visible });
  const slot = parseProject({
    meta: { name: "S", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens: [
        screen("hero", "Hero", "en", [title("title"), title("subtitle")]),
        variant("hero-69", "6.9", [title("title-69"), title("subtitle-69")]),
        variant("hero-61", "6.1", [title("title-61"), title("subtitle-61", false)]),
        variant("hero-65", "6.5", [title("subtitle-65"), { ...createShapeElement({}), id: "added" }]),
      ],
    }],
  });
  const overflowing = new Set(["title-69"]);
  const issues = collectLayoutIssues(slot, "default", {
    textOverflows: (element) => overflowing.has(element.id),
  });
  const rows = (elementId: string, measured = true) => textSizeStatus(slot, "default", "hero", elementId, issues, measured)
    .map(({ label, current, element, state }) => ({ label, current, element: element?.id ?? null, state }));

  it("reads each exact size of the slot from the Issues list", () => {
    expect(rows("title")).toEqual([
      { label: "iPhone 18 Pro · 17 Pro · 17 +5", current: true, element: "title", state: "fits" },
      { label: "iPhone 18 Pro Max · Air · 17 Pro Max +5", current: false, element: "title-69", state: "overflows" },
      { label: "iPhone 17e · 16e · 14 +9", current: false, element: "title-61", state: "fits" },
      { label: "iPhone 14 Plus · 13 Pro Max · 12 Pro Max +4", current: false, element: null, state: "unmatched" },
    ]);
    expect(rows("subtitle")[2]).toEqual({ label: "iPhone 17e · 16e · 14 +9", current: false, element: "subtitle-61", state: "hidden" });
  });

  it("never reports fits before text has been measured", () => {
    expect(rows("title", false).map(({ state }) => state)).toEqual(["checking", "checking", "checking", "unmatched"]);
  });

  // Regression: the diverged 6.5" screen holds a text layer at the selected layer's index, but a
  // guessed match would let Fit resize the wrong layer.
  it("never matches a layer once a size's structure diverged", () => {
    expect(rows("title")[3]?.element).toBeNull();
  });

  it("tells sizes that share a label apart by artboard px", () => {
    const lead = parseProject({
      ...slot,
      layouts: [{
        ...slot.layouts[0]!,
        screens: [
          { ...screen("hero", "Hero", "en", [title("title")]), artboard: { width: 603, height: 1311 } },
          { ...variant("hero-63", "6.3", [title("title-63")]), artboard: { width: 1206, height: 2622 } },
          variant("hero-69", "6.9", [title("title-69")]),
        ],
      }],
    });
    expect(textSizeStatus(lead, "default", "hero", "title", [], true).map(({ label }) => label)).toEqual([
      "iPhone 18 Pro · 17 Pro · 17 +5 · 603 × 1311",
      "iPhone 18 Pro · 17 Pro · 17 +5 · 1206 × 2622",
      "iPhone 18 Pro Max · Air · 17 Pro Max +5",
    ]);
  });
});

describe("missing-glyphs fix", () => {
  const jp = (weight: number) => ({
    family: "Noto Sans JP",
    source: "google",
    path: `assets/fonts/noto-sans-jp-${weight}.ttf`,
    weight,
  });

  function glyphProject(locale: string, text: Record<string, unknown>, fonts: unknown[] = []) {
    return parseProject({
      meta: { name: "T", schemaVersion: 1 },
      fonts,
      preferredExportLayoutId: "default",
      layouts: [{
        id: "default",
        name: "Default",
        mode: "isolated",
        screens: [screen("hero", "Hero", locale, [{ ...createTextElement({}), id: "title", name: "Headline", ...text }])],
      }],
    });
  }

  function glyphIssue(target: ReturnType<typeof glyphProject>) {
    const issue = collectLayoutIssues(target, "default").find(
      (candidate): candidate is Extract<ProjectIssue, { kind: "missing-glyphs" }> => candidate.kind === "missing-glyphs",
    );
    expect(issue).toBeDefined();
    return issue!;
  }

  it("applies the locale's registered script font at the closest registered weight, heavier on a tie", () => {
    const target = glyphProject(
      "ja",
      { content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 600 },
      [jp(400), jp(800)],
    );
    const issue = glyphIssue(target);
    expect(missingGlyphsFix(target, issue)).toEqual({ family: "Noto Sans JP", weight: 800, label: "Use Noto Sans JP" });
    expect(issueRowCopy(target, issue)?.fixLabel).toBe("Use Noto Sans JP");
  });

  it("offers no fix while the recommended CJK font is not registered", () => {
    const target = glyphProject("ja", { content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 800 });
    const issue = glyphIssue(target);
    expect(issue.recommendedFamily).toBe("Noto Sans JP");
    expect(missingGlyphsFix(target, issue)).toBeNull();
    expect(issueRowCopy(target, issue)?.fixLabel).toBeNull();
  });

  it("moves Vietnamese text to the bundled identity that draws every character, at the closest weight", () => {
    const target = glyphProject("vi", { content: "Lập kế hoạch trong vài giây", fontFamily: "Screenshot Studio Sans", weight: 400 });
    const issue = glyphIssue(target);
    expect(issue.recommendedFamily).toBeNull();
    expect(missingGlyphsFix(target, issue)).toEqual({
      family: "Screenshot Studio Display",
      weight: 400,
      label: "Use Studio Display · Regular",
    });
    expect(issueRowCopy(target, issue)?.fixLabel).toBe("Use Studio Display · Regular");
  });

  it("offers no fix for characters no bundled identity draws", () => {
    const target = glyphProject("en", { content: "Plan ✈️ trips", fontFamily: "Screenshot Studio Display", weight: 800 });
    expect(missingGlyphsFix(target, glyphIssue(target))).toBeNull();
  });

  it("reads the live layer, so a stale issue offers no fix", () => {
    const before = glyphProject("ja", { content: "今日の予定", fontFamily: "Screenshot Studio Sans", weight: 400 }, [jp(400)]);
    const issue = glyphIssue(before);
    const covered = glyphProject("ja", { content: "Plan", fontFamily: "Screenshot Studio Sans", weight: 400 }, [jp(400)]);
    expect(missingGlyphsFix(covered, issue)).toBeNull();
    const shape = parseProject({
      ...before,
      layouts: [{
        ...before.layouts[0]!,
        screens: [{ ...before.layouts[0]!.screens[0]!, elements: [{ ...createShapeElement({}), id: "title" }] }],
      }],
    });
    expect(missingGlyphsFix(shape, issue)).toBeNull();
    expect(missingGlyphsFix(before, { ...issue, elementId: "gone" })).toBeNull();
  });

  it("names the one font Fix the list offers in the footer, next to Fit text when text overflows", () => {
    const target = glyphProject("ja", { content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 800 }, [jp(400)]);
    const glyph = glyphIssue(target);
    const overflow = { kind: "text-overflow", id: "text-overflow:hero:title", level: "warning", layoutId: "default", screenId: "hero", elementId: "title" } as const;

    expect(issuesFooterNote(target, [glyph, { ...glyph, id: "again" }])).toBe(
      "Use Noto Sans JP sets the text layer in a font that draws all of its characters, on this screen only.",
    );
    expect(issuesFooterNote(target, [overflow, glyph])).toBe(
      "Fit text sets the largest size that fits, on this screen only. "
        + "Use Noto Sans JP sets the text layer in a font that draws all of its characters, on this screen only.",
    );
  });

  it("lists every font Fix label when the list offers several, and omits the footer without a Fix", () => {
    const fonts = [jp(400), { family: "Noto Sans KR", source: "google", path: "assets/fonts/noto-sans-kr-400.ttf", weight: 400 }];
    const target = parseProject({
      meta: { name: "T", schemaVersion: 1 },
      fonts,
      preferredExportLayoutId: "default",
      layouts: [{
        id: "default",
        name: "Default",
        mode: "isolated",
        screens: [
          screen("hero", "Hero", "ja", [{ ...createTextElement({}), id: "title", content: "今日の予定", fontFamily: "Screenshot Studio Display" }]),
          screen("hero-ko", "Hero", "ko", [{ ...createTextElement({}), id: "title-ko", content: "오늘의 일정", fontFamily: "Screenshot Studio Display" }]),
        ],
      }],
    });
    const issues = collectLayoutIssues(target, "default");

    expect(issuesFooterNote(target, issues)).toBe(
      "Use Noto Sans JP and Use Noto Sans KR each set a text layer in a font that draws all of its characters, on this screen only.",
    );
    const unregistered = glyphProject("ja", { content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 800 });
    expect(issuesFooterNote(unregistered, [glyphIssue(unregistered)])).toBeNull();
    expect(issuesFooterNote(target, [])).toBeNull();
  });

  it("clears the issue once the fix is applied", () => {
    const target = glyphProject("ja", { content: "今日の予定", fontFamily: "Screenshot Studio Sans", weight: 400 }, [jp(400)]);
    const fix = missingGlyphsFix(target, glyphIssue(target))!;
    const fixed = glyphProject("ja", { content: "今日の予定", fontFamily: fix.family, weight: fix.weight }, [jp(400)]);
    expect(collectLayoutIssues(fixed, "default").filter((issue) => issue.kind === "missing-glyphs")).toEqual([]);
  });
});
