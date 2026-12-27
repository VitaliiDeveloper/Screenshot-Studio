// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { Project as ProjectSchema, type Project, type Screen, type ScreenSetPolicy } from "./schema.js";
import { createTextElement } from "./factories.js";
import { cloneLocaleSet, copyScreenToLocale, localeCounterpartScreen, missingLocaleScreens, removeLocaleSet } from "./project-locale-ops.js";

const IPHONE = { width: 1320, height: 2868 };
const IPHONE_65 = { width: 1284, height: 2778 };

function screen(id: string, name: string, locale: string, extra: Partial<Screen> = {}): Screen {
  return {
    id,
    name,
    platform: "apple",
    device: "iphone",
    locale,
    direction: "ltr",
    artboard: IPHONE,
    background: { type: "solid", color: "#101827" },
    elements: [],
    ...extra,
  } as Screen;
}

function variant(id: string, name: string, locale: string, root: string): Screen {
  return screen(id, name, locale, { variantOf: root, storeTargetId: "6.5", artboard: IPHONE_65 });
}

function project(screens: Screen[], screenSetPolicies?: ScreenSetPolicy[]): Project {
  return ProjectSchema.parse({
    meta: { name: "T", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens,
      ...(screenSetPolicies ? { screenSetPolicies } : {}),
    }],
  });
}

function synced(locale: string): ScreenSetPolicy {
  return { platform: "apple", device: "iphone", locale, mode: "synchronized" };
}

const layoutOf = (value: Project) => value.layouts[0]!;
const localeNames = (value: Project, locale: string) => layoutOf(value).screens
  .filter((candidate) => candidate.locale === locale)
  .map((candidate) => `${candidate.name}${candidate.storeTargetId ? `@${candidate.storeTargetId}` : ""}`);

describe("locale counterparts", () => {
  it("pairs standalone slots by their order among unpaired screens and variants by their roots", () => {
    const standalone = (id: string, locale: string) => screen(id, "Untitled", locale, { storeTargetId: "6.5", artboard: IPHONE_65 });
    const source = project([
      screen("hero", "Untitled", "en"),
      standalone("first", "en"),
      variant("hero-65", "Untitled", "en", "hero"),
      standalone("second", "en"),
      screen("hero-de", "Untitled", "de"),
      variant("hero-de-65", "Untitled", "de", "hero-de"),
      standalone("first-de", "de"),
      standalone("second-de", "de"),
    ]);
    const layout = layoutOf(source);
    const counterpart = (id: string) => localeCounterpartScreen(layout, layout.screens.find((candidate) => candidate.id === id)!, "de")?.id;
    expect(counterpart("first")).toBe("first-de");
    expect(counterpart("second")).toBe("second-de");
    expect(counterpart("hero-65")).toBe("hero-de-65");
  });

  it("does not pair a standalone slot with a variant or guess when standalone counts differ", () => {
    const source = project([
      screen("hero", "Untitled", "en"),
      screen("more", "Untitled", "en"),
      screen("first", "Untitled", "en", { storeTargetId: "6.5", artboard: IPHONE_65 }),
      variant("hero-65", "Untitled", "en", "hero"),
      screen("hero-de", "Untitled", "de"),
      screen("more-de", "Untitled", "de"),
      variant("hero-de-65", "Untitled", "de", "hero-de"),
      variant("more-de-65", "Untitled", "de", "more-de"),
    ]);
    const layout = layoutOf(source);
    expect(localeCounterpartScreen(layout, layout.screens[2]!, "de")).toBeUndefined();
    expect(localeCounterpartScreen(layout, layout.screens[3]!, "de")?.id).toBe("hero-de-65");
  });
});

describe("missing locale screens", () => {
  it("reports source screens another locale lacks and copies one back into place", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      screen("details", "Details", "en"),
      screen("pricing", "Pricing", "en"),
      screen("hero-de", "Hero", "de"),
      screen("pricing-de", "Pricing", "de"),
    ]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([
      { locale: "de", sourceLocale: "en", sourceScreenId: "details", allSizes: false },
    ]);

    const { project: next, createdScreenId } = copyScreenToLocale(source, "default", "details", "de");
    const created = layoutOf(next).screens.find((candidate) => candidate.id === createdScreenId)!;
    expect(created).toMatchObject({ name: "Details", locale: "de" });
    expect(createdScreenId).not.toBe("details");
    expect(localeNames(next, "de")).toEqual(["Hero", "Details", "Pricing"]);
    expect(missingLocaleScreens(layoutOf(next))).toEqual([]);
    expect(localeNames(source, "de")).toEqual(["Hero", "Pricing"]);
  });

  it("matches repeated names as a multiset", () => {
    const source = project([
      screen("a1", "Untitled", "en"),
      screen("a2", "Untitled", "en"),
      screen("a1-de", "Untitled", "de"),
    ]);

    expect(missingLocaleScreens(layoutOf(source)).map((entry) => entry.sourceScreenId)).toEqual(["a2"]);
  });

  it("places a copy after the counterpart of the same occurrence of a repeated name", () => {
    const source = project([
      screen("u1", "Untitled", "en"),
      screen("u2", "Untitled", "en"),
      screen("pricing", "Pricing", "en"),
      screen("u1-de", "Untitled", "de"),
      screen("u2-de", "Untitled", "de"),
    ]);

    const { project: next } = copyScreenToLocale(source, "default", "pricing", "de");
    expect(localeNames(next, "de")).toEqual(["Untitled", "Untitled", "Pricing"]);
  });

  it("matches the anchor by occurrence when a repeated name is not adjacent", () => {
    const source = project([
      screen("a1", "A", "en"),
      screen("b", "B", "en"),
      screen("a2", "A", "en"),
      screen("a1-de", "A", "de"),
      screen("a2-de", "A", "de"),
    ]);

    const { project: next } = copyScreenToLocale(source, "default", "b", "de");
    expect(localeNames(next, "de")).toEqual(["A", "B", "A"]);
  });

  it("restores the base order whichever missing screen with a repeated name is copied first", () => {
    const base = [
      screen("u1", "Untitled", "en"),
      screen("u2", "Untitled", "en"),
      screen("pricing", "Pricing", "en"),
      screen("u3", "Untitled", "en"),
    ];
    const de = [screen("u1-de", "Untitled", "de"), screen("u2-de", "Untitled", "de")];

    for (const order of [["pricing", "u3"], ["u3", "pricing"]]) {
      let next = project([...base, ...de]);
      for (const id of order) next = copyScreenToLocale(next, "default", id, "de").project;
      expect(localeNames(next, "de")).toEqual(["Untitled", "Untitled", "Pricing", "Untitled"]);
      expect(missingLocaleScreens(layoutOf(next))).toEqual([]);
    }
  });

  it("accepts locale-specific names when each size row is complete", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      screen("details", "Details", "en"),
      screen("hero-ar", "البطل", "ar", { direction: "rtl" }),
      screen("details-ar", "التفاصيل", "ar", { direction: "rtl" }),
    ]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([]);
  });

  it("reads an unmatched name in a complete row as a rename, since names cannot show it is another screen", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      screen("details", "Details", "en"),
      screen("hero-de", "Hero", "de"),
      screen("details-de", "Einzelheiten", "de"),
    ]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([]);
  });

  it("reports the trailing screens of a short row when names differ, and appends the copy", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      screen("details", "Details", "en"),
      screen("pricing", "Pricing", "en"),
      screen("hero-de", "Start", "de"),
      screen("details-de", "Einzelheiten", "de"),
    ]);

    expect(missingLocaleScreens(layoutOf(source)).map((entry) => entry.sourceScreenId)).toEqual(["pricing"]);
    const { project: next } = copyScreenToLocale(source, "default", "pricing", "de");
    expect(localeNames(next, "de")).toEqual(["Start", "Einzelheiten", "Pricing"]);
  });

  it("bakes the target locale direction into the copy", () => {
    const text = { ...createTextElement({ x: 100 }), id: "title", width: 200 };
    const source = project([
      screen("intro", "Intro", "en"),
      screen("hero", "Hero", "en", { elements: [text] }),
      screen("intro-ar", "Intro", "ar", { direction: "rtl" }),
    ]);

    const { project: next, createdScreenId } = copyScreenToLocale(source, "default", "hero", "ar");
    const created = layoutOf(next).screens.find((candidate) => candidate.id === createdScreenId)!;
    expect(created.direction).toBe("rtl");
    expect(created.elements[0]).toMatchObject({ x: IPHONE.width - 100 - 200, align: "right" });
    expect(created.elements[0]!.id).not.toBe("title");
  });

  it("treats a synchronized slot as one issue and fills every size of the target family", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      screen("details", "Details", "en"),
      variant("hero-65", "Hero", "en", "hero"),
      variant("details-65", "Details", "en", "details"),
      screen("hero-de", "Hero", "de"),
      variant("hero-de-65", "Hero", "de", "hero-de"),
    ], [synced("en"), synced("de")]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([
      { locale: "de", sourceLocale: "en", sourceScreenId: "details", allSizes: true },
    ]);

    const { project: next, createdScreenId } = copyScreenToLocale(source, "default", "details", "de");
    expect(localeNames(next, "de")).toEqual(["Hero", "Details", "Hero@6.5", "Details@6.5"]);
    const copiedVariant = layoutOf(next).screens.find((candidate) =>
      candidate.locale === "de" && candidate.storeTargetId === "6.5" && candidate.name === "Details"
    )!;
    expect(copiedVariant).toMatchObject({ variantOf: createdScreenId, artboard: IPHONE_65 });
    expect(missingLocaleScreens(layoutOf(next))).toEqual([]);
  });

  it("creates a missing family with the source family's policy", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      variant("hero-65", "Hero", "en", "hero"),
      screen("web-de", "Web", "de", { platform: "web", device: "desktop", artboard: { width: 1920, height: 1080 } } as Partial<Screen>),
    ], [synced("en")]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([
      { locale: "de", sourceLocale: "en", sourceScreenId: "hero", allSizes: true },
    ]);

    const { project: next } = copyScreenToLocale(source, "default", "hero", "de");
    expect(localeNames(next, "de")).toEqual(["Web", "Hero", "Hero@6.5"]);
    expect(layoutOf(next).screenSetPolicies).toContainEqual(synced("de"));
  });

  it("pairs an independent exact-size copy with the same-named target slot", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      variant("hero-65", "Hero", "en", "hero"),
      screen("hero-de", "Hero", "de"),
    ]);

    expect(missingLocaleScreens(layoutOf(source))).toEqual([
      { locale: "de", sourceLocale: "en", sourceScreenId: "hero-65", allSizes: false },
    ]);
    const { project: next, createdScreenId } = copyScreenToLocale(source, "default", "hero-65", "de");
    expect(layoutOf(next).screens.find((candidate) => candidate.id === createdScreenId))
      .toMatchObject({ variantOf: "hero-de", storeTargetId: "6.5" });
  });

  it("pairs a variant of a repeated-name root with the same occurrence of the target slot", () => {
    const source = project([
      screen("u1", "Untitled", "en"),
      variant("u1-65", "Untitled", "en", "u1"),
      screen("u2", "Untitled", "en"),
      variant("u2-65", "Untitled", "en", "u2"),
      screen("u1-de", "Untitled", "de"),
      screen("u2-de", "Untitled", "de"),
    ]);

    const second = copyScreenToLocale(source, "default", "u2-65", "de");
    expect(layoutOf(second.project).screens.find((candidate) => candidate.id === second.createdScreenId))
      .toMatchObject({ variantOf: "u2-de" });
    const first = copyScreenToLocale(second.project, "default", "u1-65", "de");
    expect(layoutOf(first.project).screens.find((candidate) => candidate.id === first.createdScreenId))
      .toMatchObject({ variantOf: "u1-de" });
  });

  it("falls back to the first free same-named slot when the occurrence counterpart is taken", () => {
    const source = project([
      screen("u1", "Untitled", "en"),
      screen("u2", "Untitled", "en"),
      variant("u2-65", "Untitled", "en", "u2"),
      screen("u1-de", "Untitled", "de"),
      screen("u2-de", "Untitled", "de"),
      variant("u2-de-65", "Untitled", "de", "u2-de"),
    ]);
    const extra = copyScreenToLocale(source, "default", "u2-65", "de");

    expect(layoutOf(extra.project).screens.find((candidate) => candidate.id === extra.createdScreenId))
      .toMatchObject({ variantOf: "u1-de" });
  });

  it("rejects copies into the same, an unknown, or a synchronized exact-size slot", () => {
    const source = project([
      screen("hero", "Hero", "en"),
      variant("hero-65", "Hero", "en", "hero"),
      screen("hero-de", "Hero", "de"),
      variant("hero-de-65", "Hero", "de", "hero-de"),
    ], [synced("en"), synced("de")]);

    expect(() => copyScreenToLocale(source, "default", "hero", "en")).toThrow(/already in locale/);
    expect(() => copyScreenToLocale(source, "default", "hero", "fr")).toThrow(/Unknown locale/);
    expect(() => copyScreenToLocale(source, "default", "hero-65", "de")).toThrow(/primary screen/);
  });
});

describe("large localized screen sets", () => {
  it("preserves variant links, standalone sizes, and fresh IDs across clone and removal cycles", () => {
    const sourceScreens = Array.from({ length: 10 }, (_, index) => {
      const root = `hero-${index}`;
      return [
        screen(root, `Hero ${index}`, "en", { elements: [{ ...createTextElement({}), id: `title-${index}` }] }),
        variant(`${root}-65`, `Hero ${index}`, "en", root),
        screen(`standalone-${index}`, `Standalone ${index}`, "en", { storeTargetId: "6.5", artboard: IPHONE_65 }),
      ];
    }).flat();
    const source = project(sourceScreens);
    const originalScreens = structuredClone(layoutOf(source).screens);
    let next = source;
    for (const locale of ["ar", "ja", "uk", "fr"]) {
      next = cloneLocaleSet(next, "default", "en", locale, locale === "ar" ? "rtl" : "ltr");
      const localized = layoutOf(next).screens.filter((candidate) => candidate.locale === locale);
      expect(localized).toHaveLength(sourceScreens.length);
      expect(localized.map(({ name }) => name)).toEqual(sourceScreens.map(({ name }) => name));
      for (const candidate of localized) {
        expect(candidate.direction).toBe(locale === "ar" ? "rtl" : "ltr");
        if (candidate.variantOf) {
          expect(localized.find(({ id }) => id === candidate.variantOf)).toMatchObject({
            name: candidate.name, locale, artboard: IPHONE,
          });
        }
      }
      expect(localized.filter((candidate) => candidate.variantOf)).toHaveLength(10);
      expect(localized.filter((candidate) => candidate.storeTargetId && !candidate.variantOf)).toHaveLength(10);
      expect(localized.flatMap(({ elements }) => elements)).toHaveLength(10);
      expect(() => ProjectSchema.parse(next)).not.toThrow();
    }
    const allScreens = layoutOf(next).screens;
    expect(new Set(allScreens.map(({ id }) => id)).size).toBe(150);
    const elementIds = allScreens.flatMap(({ elements }) => elements.map(({ id }) => id));
    expect(elementIds).toHaveLength(50);
    expect(new Set(elementIds).size).toBe(50);
    expect(layoutOf(source).screens).toEqual(originalScreens);
    for (const locale of ["ja", "ar", "fr", "uk"]) {
      next = ProjectSchema.parse(JSON.parse(JSON.stringify(removeLocaleSet(next, "default", locale))));
      expect(layoutOf(next).screens.some((candidate) => candidate.locale === locale)).toBe(false);
    }
    expect(layoutOf(next).screens).toEqual(originalScreens);
  });
});

describe("highlights across locales", () => {
  const fragments = [{ start: 11, end: 16, color: "#FFD60A" }];
  const highlighted = () => project([
    screen("hero", "Hero", "en", {
      elements: [{ ...createTextElement({}), id: "title", content: "Track your sleep", fragments }],
    }),
    screen("details", "Details", "en"),
    screen("details-de", "Details", "de"),
  ]);
  const title = (value: Project, locale: string) => layoutOf(value).screens
    .find((candidate) => candidate.locale === locale && candidate.name === "Hero")!.elements[0]!;

  it("clones a locale with each text and its highlights together", () => {
    const cloned = cloneLocaleSet(highlighted(), "default", "en", "fr");
    expect(title(cloned, "fr")).toMatchObject({ content: "Track your sleep", fragments });
    expect(() => ProjectSchema.parse(cloned)).not.toThrow();
  });

  it("copies a screen into a locale with each text and its highlights together", () => {
    const { project: copied } = copyScreenToLocale(highlighted(), "default", "hero", "de");
    expect(title(copied, "de")).toMatchObject({ content: "Track your sleep", fragments });
  });
});
