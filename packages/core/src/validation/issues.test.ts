// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  addScreenToProject,
  createDeviceFrameElement,
  createImageElement,
  createScreenshotElement,
  createTextElement,
  ensureStoreTargetVariant,
  parseProject,
  setOutputFamilyScreenSetMode,
  type Element,
  type Project,
} from "@screenshot-studio/core/model";
import { collectLayoutIssues, missingGlyphsMessage, type ProjectIssue } from "./issues.js";

function text(id: string, content: string, visible = true) {
  return { ...createTextElement({}), id, content, visible };
}

function screen(id: string, name: string, locale: string, elements: Element[] = []) {
  return {
    id,
    name,
    platform: "apple",
    device: "iphone",
    locale,
    artboard: { width: 1320, height: 2868 },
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
      screen("hero", "Hero", "en", [
        text("long-title", "long"),
        text("short-title", "short"),
        text("hidden-title", "long", false),
        {
          id: "group",
          type: "group",
          x: 0,
          y: 0,
          width: 400,
          height: 240,
          children: [text("group-long", "long"), text("group-hidden", "long", false)],
        } as Element,
      ]),
      screen("details", "Details", "en"),
      screen("hero-de", "Hero", "de", [text("de-long", "long")]),
    ],
  }],
});

const overflowsWhenLong = (element: { content: string }) => element.content === "long";

describe("collectLayoutIssues", () => {
  it("lists blockers first, then visible overflowing text in screen order", () => {
    expect(collectLayoutIssues(project, "default", { textOverflows: overflowsWhenLong })).toEqual([
      {
        kind: "missing-locale-screen",
        id: "missing-locale-screen:de:details",
        level: "blocker",
        layoutId: "default",
        locale: "de",
        sourceLocale: "en",
        sourceScreenId: "details",
        allSizes: false,
      },
      expect.objectContaining({ kind: "text-overflow", level: "warning", screenId: "hero", elementId: "long-title" }),
      expect.objectContaining({ kind: "text-overflow", screenId: "hero", elementId: "group-long" }),
      expect.objectContaining({ kind: "text-overflow", screenId: "hero-de", elementId: "de-long" }),
    ]);
  });

  it("skips overflow until a measurer is supplied", () => {
    expect(collectLayoutIssues(project, "default").map((issue) => issue.kind))
      .toEqual(["missing-locale-screen"]);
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
            { ...createScreenshotElement({ assetUrl: "assets/gone.png" }), id: "shot" },
            { ...createImageElement({ assetUrl: "assets/here.png" }), id: "kept" },
            { ...createDeviceFrameElement({ assetUrl: "assets/gone.png" }), id: "frame" },
            { ...createDeviceFrameElement(), id: "empty-frame" },
            { ...createImageElement({ assetUrl: "assets/gone.png" }), id: "hidden-image", visible: false },
            {
              id: "hidden-group",
              type: "group",
              x: 0,
              y: 0,
              width: 300,
              height: 300,
              visible: false,
              children: [{ ...createImageElement({ assetUrl: "assets/gone.png" }), id: "grouped" }],
            } as Element,
          ]),
          background: { type: "image", assetUrl: "assets/gone-bg.png", fit: "cover", color: "#000000" },
        },
        screen("details", "Details", "en", [{ ...text("long-title", "long"), id: "details-title" }]),
      ],
    }],
  });
  const imageMissing = (assetUrl: string) => assetUrl.includes("gone");

  it("reports each visible usage as a blocker before overflow warnings", () => {
    expect(collectLayoutIssues(media, "default", { imageMissing, textOverflows: overflowsWhenLong })).toEqual([
      {
        kind: "missing-image",
        id: "missing-image:hero:background",
        level: "blocker",
        layoutId: "default",
        screenId: "hero",
        elementId: null,
        assetUrl: "assets/gone-bg.png",
      },
      expect.objectContaining({ kind: "missing-image", screenId: "hero", elementId: "shot", assetUrl: "assets/gone.png" }),
      expect.objectContaining({ kind: "missing-image", screenId: "hero", elementId: "frame", assetUrl: "assets/gone.png" }),
      expect.objectContaining({ kind: "text-overflow", screenId: "details", elementId: "details-title" }),
    ]);
  });

  it("skips missing images until the image cache is supplied", () => {
    expect(collectLayoutIssues(media, "default").map((issue) => issue.kind)).toEqual([]);
  });

  describe("unequal connected artboards", () => {
    const strip = (mode: "connected" | "isolated", second: { width: number; height: number }) => parseProject({
      meta: { name: "T", schemaVersion: 1 },
      fonts: [],
      preferredExportLayoutId: "default",
      layouts: [{
        id: "default",
        name: "Default",
        mode,
        screens: [
          screen("first", "First", "en"),
          { ...screen("second", "Second", "en"), artboard: second },
          { ...screen("other-locale", "Other", "de"), artboard: { width: 1000, height: 2000 } },
        ],
      }],
    });

    const unequal = (mode: "connected" | "isolated", second: { width: number; height: number }) =>
      collectLayoutIssues(strip(mode, second), "default").filter(({ kind }) => kind === "unequal-connected-artboard");

    it("warns on a screen whose artboard differs from its strip", () => {
      expect(unequal("connected", { width: 1320, height: 2778 })).toEqual([{
        kind: "unequal-connected-artboard",
        id: "unequal-connected-artboard:second",
        level: "warning",
        layoutId: "default",
        screenId: "second",
        elementId: null,
        stripArtboard: { width: 1320, height: 2868 },
      }]);
    });

    it("stays quiet on an equal strip, across exact groups, and in isolated layouts", () => {
      expect(unequal("connected", { width: 1320, height: 2868 })).toEqual([]);
      expect(unequal("isolated", { width: 1320, height: 2778 })).toEqual([]);
    });
  });
});

describe("empty-variant issues", () => {
  const withElements = (current: Project, matches: (id: string, variantOf?: string) => boolean, elements: Element[]) =>
    parseProject({
      ...current,
      layouts: current.layouts.map((layout) => ({
        ...layout,
        screens: layout.screens.map((item) => matches(item.id, item.variantOf) ? { ...item, elements } : item),
      })),
    });
  /** A screen added to a Sync sizes family that already has a 6.5 size, before any layer is added. */
  const added = () => {
    const base = parseProject({
      ...project,
      layouts: [{ ...project.layouts[0]!, screens: [screen("hero", "Hero", "en", [text("title", "short")])] }],
    });
    const sized = ensureStoreTargetVariant(base, "default", "hero", { id: "6.5", width: 1284, height: 2778 }).project;
    return addScreenToProject(
      setOutputFamilyScreenSetMode(sized, "default", "hero", "synchronized"),
      "default",
      { id: "pricing", name: "Pricing", platform: "apple", device: "iphone", locale: "en", artboard: { width: 1320, height: 2868 } },
    );
  };
  const isRoot = (id: string) => id === "pricing";
  const isVariant = (_id: string, variantOf?: string) => variantOf === "pricing";

  it("warns when layers were added to the primary screen only", () => {
    const filled = withElements(added(), isRoot, [text("pricing-title", "short")]);
    const variant = filled.layouts[0]!.screens.find((item) => item.variantOf === "pricing")!;

    expect(variant.elements).toEqual([]);
    expect(collectLayoutIssues(filled, "default")).toEqual([{
      kind: "empty-variant",
      id: `empty-variant:${variant.id}`,
      level: "warning",
      layoutId: "default",
      screenId: variant.id,
      elementId: null,
      rootScreenId: "pricing",
    }]);
  });

  it("warns when every layer of the variant is hidden", () => {
    const filled = withElements(added(), isRoot, [text("pricing-title", "short")]);
    const hidden = withElements(filled, isVariant, [text("variant-title", "short", false)]);

    expect(collectLayoutIssues(hidden, "default").map(({ kind }) => kind)).toEqual(["empty-variant"]);
  });

  it("stays quiet while the whole slot is blank and once the variant has a visible layer", () => {
    const filled = withElements(added(), isRoot, [text("pricing-title", "short")]);

    expect(collectLayoutIssues(added(), "default")).toEqual([]);
    expect(collectLayoutIssues(withElements(filled, isVariant, [text("variant-title", "short")]), "default")).toEqual([]);
  });
});

describe("native-placement issues", () => {
  const nativeShot = (overrides: Record<string, unknown> = {}) => ({
    ...createScreenshotElement({ assetUrl: "assets/shot.png" }),
    id: "shot",
    x: 100,
    y: 200,
    width: 1080,
    height: 2300,
    fit: "native",
    cornerRadius: 0,
    nativeInsets: { top: 80, right: 0, bottom: 20, left: 0 },
    ...overrides,
  }) as Element;
  const layoutWith = (elements: Element[]) => parseProject({
    meta: { name: "T", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "isolated", screens: [screen("hero", "Hero", "en", elements)] }],
  });
  const checks = {
    imageSize: () => ({ width: 1080, height: 2400 }),
    exportScale: () => 1,
  };
  const reasons = (elements: Element[], extra = {}) => collectLayoutIssues(layoutWith(elements), "default", { ...checks, ...extra })
    .flatMap((issue) => issue.kind === "native-placement" ? issue.reasons : []);

  it("reports nothing for a 1:1 shot that matches its cropped source on whole pixels", () => {
    expect(reasons([nativeShot()])).toEqual([]);
  });

  it("reports every reason the export check would reject", () => {
    expect(reasons([
      nativeShot({ x: 100.5, rotation: 3, blur: 4, width: 1000 }),
      text("over", "short"),
    ], { exportScale: () => 2 })).toEqual([
      "export-scale", "fractional-position", "transform", "effect", "size-mismatch", "covered",
    ]);
  });

  it("checks the group a shot sits in and the artboard edge", () => {
    const group = {
      id: "group", type: "group", x: 300, y: 0, width: 1080, height: 2300, opacity: 0.5,
      children: [nativeShot({ x: 0, y: 0 })],
    } as Element;
    expect(reasons([group])).toEqual(["transform", "off-artboard"]);
  });

  it("flags insets that remove the whole image", () => {
    expect(reasons([nativeShot({ nativeInsets: { top: 2400, right: 0, bottom: 0, left: 0 } })]))
      .toEqual(["insets-exceed-image"]);
  });
});

describe("missing-glyphs issues", () => {
  const glyphProject = (locale: string, elements: Element[], fonts: Project["fonts"] = []) => parseProject({
    meta: { name: "T", schemaVersion: 1 },
    fonts,
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "isolated", screens: [screen("hero", "Hero", locale, elements)] }],
  });
  const display = (id: string, content: string, weight = 800) => ({
    ...text(id, content), fontFamily: "Screenshot Studio Display", weight,
  });
  const glyphIssues = (project: Project) => collectLayoutIssues(project, "default")
    .filter((issue): issue is Extract<ProjectIssue, { kind: "missing-glyphs" }> => issue.kind === "missing-glyphs");

  it("warns about CJK copy in a built-in family and names the locale's script font", () => {
    const [issue] = glyphIssues(glyphProject("ja", [display("headline", "今日の予定を、すばやく。")]));

    expect(issue).toEqual({
      kind: "missing-glyphs",
      id: "missing-glyphs:hero:headline",
      level: "warning",
      layoutId: "default",
      screenId: "hero",
      elementId: "headline",
      fontFamily: "Screenshot Studio Display",
      weight: 800,
      characters: ["今", "日", "の", "予", "定", "を", "、", "す"],
      missingCount: 12,
      scripts: ["CJK ideographs", "Japanese kana", "CJK punctuation"],
      recommendedFamily: "Noto Sans JP",
      recommendedFamilyRegistered: false,
    });
    expect(missingGlyphsMessage(issue!)).toBe(
      "Studio Display · ExtraBold has no glyphs for \"今日の予定を、す\" and 4 more (CJK ideographs, Japanese kana, CJK punctuation), "
        + "which would render in a machine-dependent system font; register Noto Sans JP for this locale",
    );
  });

  it("asks to set the text in the locale's script font once the project registers it", () => {
    const [issue] = glyphIssues(glyphProject("ja", [display("headline", "今日の予定")], [
      { family: "Noto Sans JP", source: "google", path: "assets/fonts/noto-sans-jp-400.ttf", weight: 400 },
    ]));

    expect(issue).toMatchObject({ recommendedFamily: "Noto Sans JP", recommendedFamilyRegistered: true });
    expect(missingGlyphsMessage(issue!)).toBe(
      "Studio Display · ExtraBold has no glyphs for \"今日の予定\" (CJK ideographs, Japanese kana), "
        + "which would render in a machine-dependent system font; set this text in Noto Sans JP",
    );
  });

  it("stays quiet for Arabic, Hebrew, Latin, Cyrillic, and Greek copy the built-in faces draw", () => {
    expect(glyphIssues(glyphProject("ar", [
      display("ar", "ابدأ يومك بخطة واضحة"),
      display("he", "תכננו את היום בשניות", 400),
      display("uk", "Плануйте день за секунди", 600),
      { ...text("sans", "Hello, world"), fontFamily: "Screenshot Studio Sans", weight: 400 },
      // The default font draws Cyrillic and Greek from its bundled Noto Sans script faces.
      { ...text("sans-uk", "Плануйте день за секунди · Ελλάδα"), fontFamily: "Screenshot Studio Sans", weight: 400 },
    ]))).toEqual([]);
  });

  it("names Latin Extended letters the default font cannot draw", () => {
    // Latin Extended-A (Polish, Czech) comes from Studio Sans's bundled Noto Sans subset; Vietnamese
    // tone letters (U+1EA0-1EF1) are a separate subset Studio Sans does not bundle.
    expect(glyphIssues(glyphProject("pl", [
      { ...text("sans-pl", "Zażółć gęślą jaźń"), fontFamily: "Screenshot Studio Sans", weight: 400 },
      { ...text("sans-cs", "Příliš žluťoučký kůň úpěl ďábelské ódy"), fontFamily: "Screenshot Studio Sans", weight: 400 },
    ]))).toEqual([]);

    const [issue] = glyphIssues(glyphProject("vi", [
      { ...text("sans-vi", "Lập kế hoạch trong vài giây"), fontFamily: "Screenshot Studio Sans", weight: 400 },
    ]));

    expect(issue).toMatchObject({ characters: ["ậ", "ế", "ạ"], scripts: ["Latin Extended"] });
  });

  it("checks only visible built-in text and suggests any covering font outside CJK locales", () => {
    const project = glyphProject("th", [
      display("hidden", "漢字", 400),
      { ...display("thai", "สวัสดี 👋", 400) },
      { ...text("custom", "漢字"), fontFamily: "Noto Sans JP", weight: 400 },
    ], [{ family: "Noto Sans JP", source: "google", path: "assets/fonts/noto-sans-jp-400.ttf", weight: 400 }]);
    const hidden = { ...project, layouts: [{ ...project.layouts[0]!, screens: [{
      ...project.layouts[0]!.screens[0]!,
      elements: project.layouts[0]!.screens[0]!.elements.map((element) => element.id === "hidden" ? { ...element, visible: false } : element),
    }] }] };
    const issues = glyphIssues(hidden);

    expect(issues.map((issue) => [issue.elementId, issue.scripts, issue.recommendedFamily])).toEqual([
      ["thai", ["Thai", "emoji"], null],
    ]);
    expect(missingGlyphsMessage(issues[0]!)).toMatch(/set this text in a registered font that covers them$/);
  });
});

describe("fragment-placement issues", () => {
  const highlight = "#FFD60A";
  const highlighted = (id: string, content: string, fragment: string, visible = true) => {
    const start = content.indexOf(fragment);
    return { ...text(id, content, visible), fragments: [{ start, end: start + fragment.length, color: highlight }] } as Element;
  };
  const issuesFor = (locale: string, direction: "ltr" | "rtl", elements: Element[]) => collectLayoutIssues(parseProject({
    meta: { name: "T", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens: [{ ...screen("hero", "Hero", locale, elements), direction }],
    }],
  }), "default").filter((issue) => issue.kind === "fragment-placement");

  it("blocks a highlight edge inside an embedded run of the other direction", () => {
    expect(issuesFor("he", "rtl", [highlighted("title", "השווה את iPhone 15 Pro לדגמים", "15 Pro")])).toEqual([{
      kind: "fragment-placement",
      id: "fragment-placement:hero:title",
      level: "blocker",
      layoutId: "default",
      screenId: "hero",
      elementId: "title",
      reasons: ["mixed-direction"],
    }]);
  });

  it("blocks a highlight inside a group and reads the screen's direction", () => {
    const group = {
      id: "group", type: "group", x: 0, y: 0, width: 400, height: 240,
      children: [highlighted("child", "Say مرحبا بالعالم today", "بالعالم")],
    } as Element;
    expect(issuesFor("en", "ltr", [group]).map((issue) => issue.elementId)).toEqual(["child"]);
  });

  it("reports nothing for a whole run, plain text or a hidden layer", () => {
    expect(issuesFor("he", "rtl", [
      highlighted("whole", "השווה את iPhone 15 Pro לדגמים", "iPhone 15 Pro"),
      text("plain", "השווה את iPhone 15 Pro לדגמים"),
      highlighted("hidden", "השווה את iPhone 15 Pro לדגמים", "15 Pro", false),
    ])).toEqual([]);
  });
});

describe("missing-highlights issues", () => {
  const yellow = "#FFD60A";
  const marked = (id: string, content: string) => ({ ...text(id, content), fragments: [{ start: 0, end: 5, color: yellow }] }) as Element;
  const layoutWith = (screens: unknown[]) => parseProject({
    meta: { name: "T", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "isolated", screens }],
  });
  const gaps = (current: Project) => collectLayoutIssues(current, "default").filter((issue) => issue.kind === "missing-highlights");

  it("warns on a translation that lost its base-locale layer's highlights", () => {
    expect(gaps(layoutWith([
      screen("hero", "Hero", "en", [marked("title", "Track every run"), text("note", "Plain")]),
      screen("hero-de", "Hero", "de", [text("de-title", "Jeden Lauf verfolgen"), text("de-note", "Schlicht")]),
    ]))).toEqual([{
      kind: "missing-highlights",
      id: "missing-highlights:hero-de:de-title",
      level: "warning",
      layoutId: "default",
      screenId: "hero-de",
      elementId: "de-title",
      relation: "base-locale",
      counterpartScreenId: "hero",
      counterpartElementId: "title",
      counterpartLocale: "en",
      counterpartHighlights: 1,
    }]);
  });

  it("warns on a size that lacks its primary size's highlights", () => {
    const sized = ensureStoreTargetVariant(
      layoutWith([screen("hero", "Hero", "en", [marked("title", "Track every run")])]),
      "default",
      "hero",
      { id: "6.5", width: 1284, height: 2778 },
    ).project;
    const layout = sized.layouts[0]!;
    const variant = layout.screens.find((item) => item.variantOf === "hero")!;
    const stripped = parseProject({
      ...sized,
      layouts: [{
        ...layout,
        screens: layout.screens.map((item) => item.id !== variant.id ? item : {
          ...item,
          elements: item.elements.map((element) => ({ ...element, fragments: undefined })),
        }),
      }],
    });
    expect(gaps(stripped)).toEqual([expect.objectContaining({
      screenId: variant.id,
      elementId: variant.elements[0]!.id,
      relation: "primary-size",
      counterpartScreenId: "hero",
      counterpartElementId: "title",
    })]);
  });

  it("warns on a text layer inside a group, paired by its position in the group", () => {
    const badge = (id: string, children: Element[]) => ({
      id, type: "group", x: 0, y: 0, width: 600, height: 200, rotation: 0, opacity: 1, locked: false, visible: true, children,
    }) as Element;
    expect(gaps(layoutWith([
      screen("hero", "Hero", "en", [badge("badge", [marked("badge-label", "Top rated")])]),
      screen("hero-de", "Hero", "de", [badge("de-badge", [text("de-badge-label", "Bestbewertet")])]),
    ]))).toEqual([expect.objectContaining({
      screenId: "hero-de",
      elementId: "de-badge-label",
      relation: "base-locale",
      counterpartElementId: "badge-label",
    })]);
  });

  it("stays quiet for highlighted, blank, hidden or unpaired layers and a base without highlights", () => {
    expect(gaps(layoutWith([
      screen("hero", "Hero", "en", [marked("title", "Track every run"), marked("blank", "Blank"), marked("hidden", "Hidden"), text("plain", "Plain")]),
      screen("hero-de", "Hero", "de", [marked("de-title", "Jeden Lauf"), text("de-blank", " "), text("de-hidden", "Versteckt", false), text("de-plain", "Schlicht")]),
      screen("more", "More", "en", [marked("more-title", "Share it today")]),
      screen("more-de", "Others", "de", [text("more-de-title", "Teile es heute")]),
    ]))).toEqual([]);
  });
});
