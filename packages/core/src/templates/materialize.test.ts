// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { DEFAULT_STORE_SPECS, leadStoreSizeId, listStoreTargets } from "@screenshot-studio/core/export";
import { Project, parseProject, type Project as ProjectModel, type Screen } from "@screenshot-studio/core/model";
import { createScreenFromTemplate, createScreensFromTemplatePack } from "./materialize.js";
import type { ScreenTemplate, TemplatePack } from "./schemas.js";

const specs = DEFAULT_STORE_SPECS;
const BUILT_IN_FAMILY = "Screenshot Studio Display";

function project(mode: "isolated" | "connected" = "isolated", screens: unknown[] = []): ProjectModel {
  return Project.parse({
    meta: { name: "Materialize", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode, screens: [seedScreen(), ...screens] }],
  });
}

/** A layout needs one screen; this one lives in another output family and stays untouched. */
function seedScreen(): unknown {
  return {
    id: "seed", name: "Seed", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
    artboard: { width: 1320, height: 2868 }, background: { type: "solid", color: "#000000" }, elements: [],
  };
}

function rtlScreen(): unknown {
  return {
    id: "hero-ar", name: "Hero AR", platform: "android", device: "phone", locale: "ar", direction: "rtl",
    artboard: { width: 1080, height: 1920 }, background: { type: "solid", color: "#000000" }, elements: [],
  };
}

function template(overrides: Partial<ScreenTemplate> = {}): ScreenTemplate {
  return {
    id: "feature",
    name: "Feature",
    platform: "android",
    device: "phone",
    artboard: { width: 1080, height: 1920 },
    background: { type: "linear-gradient", from: "#000000", to: "#FFFFFF", angle: 30 },
    elements: [
      {
        id: "headline", type: "text", x: 100, y: 120, width: 300, height: 200, rotation: 0, opacity: 1,
        locked: false, visible: true, content: "Headline", fontFamily: BUILT_IN_FAMILY, size: 72, weight: 800,
        lineHeight: 1.2, letterSpacing: 0, align: "left", color: "#FFFFFF",
      },
      {
        id: "accent", type: "shape", x: 600, y: 400, width: 200, height: 100, rotation: 0, opacity: 1,
        locked: false, visible: true, kind: "rect", fill: "#38BDF8", radius: 0,
      },
    ],
    ...overrides,
  } as ScreenTemplate;
}

function expectValid(next: ProjectModel): void {
  expect(() => parseProject(structuredClone(next))).not.toThrow();
}

function screensOf(next: ProjectModel): Screen[] {
  return next.layouts[0]!.screens.filter(({ id }) => id !== "seed");
}

describe("createScreenFromTemplate — root screens", () => {
  it("appends one schema-valid root screen carrying the template content under fresh element ids", () => {
    const base = project();
    const { project: next, screen } = createScreenFromTemplate(base, "default", template(), "en");

    expect(screensOf(next)).toEqual([screen]);
    expect(screen).toMatchObject({
      id: "feature", name: "Feature", platform: "android", device: "phone",
      locale: "en", direction: "ltr", artboard: { width: 1080, height: 1920 },
      background: { type: "linear-gradient", angle: 30 },
    });
    expect(screen).not.toHaveProperty("storeTargetId");
    expect(screen).not.toHaveProperty("variantOf");
    expect(screen.elements.map(({ type, x }) => ({ type, x }))).toEqual([
      { type: "text", x: 100 }, { type: "shape", x: 600 },
    ]);
    expect(screen.elements.map(({ id }) => id)).not.toContain("headline");
    expect(new Set(screen.elements.map(({ id }) => id)).size).toBe(2);
    expect(screensOf(base)).toEqual([]);
    expect(next.layouts[0]!.screens[0]).toEqual(base.layouts[0]!.screens[0]);
    expectValid(next);
  });

  it("rejects an empty or whitespace locale before touching the project", () => {
    for (const locale of ["", "   "]) {
      expect(() => createScreenFromTemplate(project(), "default", template(), locale)).toThrow(/locale must not be empty/);
    }
  });

  it("strictly validates the template input", () => {
    const invalid = { ...template(), unexpected: true } as unknown as ScreenTemplate;
    expect(() => createScreenFromTemplate(project(), "default", invalid, "en")).toThrow();
    expect(() => createScreenFromTemplate(project(), "default", template({ id: "Not A Slug" }), "en")).toThrow(/slug/);
  });

  it("accepts built-in fonts and registered uploads but names every unregistered identity", () => {
    const custom = template({
      elements: [
        { ...template().elements[0]!, fontFamily: "Brand", weight: 700 } as ScreenTemplate["elements"][number],
        { ...template().elements[0]!, id: "other", fontFamily: "Brand", weight: 400 } as ScreenTemplate["elements"][number],
      ],
    });
    expect(() => createScreenFromTemplate(project(), "default", custom, "en"))
      .toThrow(`Template "feature" requires unregistered font identities: "Brand" 700, "Brand" 400`);

    const registered = {
      ...project(),
      fonts: [
        { family: "Brand", source: "uploaded" as const, path: "assets/fonts/brand-700.ttf", weight: 700 as const },
        { family: "Brand", source: "uploaded" as const, path: "assets/fonts/brand-400.ttf", weight: 400 as const },
      ],
    };
    expect(() => createScreenFromTemplate(registered, "default", custom, "en")).not.toThrow();
  });

  it("bakes LTR template geometry into an RTL locale exactly once", () => {
    const { project: next, screen } = createScreenFromTemplate(project("isolated", [rtlScreen()]), "default", template(), "ar");
    expect(screen.direction).toBe("rtl");
    // Physical x mirrors across the 1080 artboard: 1080 − x − width.
    expect(screen.elements.map(({ x }) => x)).toEqual([1080 - 100 - 300, 1080 - 600 - 200]);
    expect(screensOf(next).find(({ id }) => id === screen.id)).toEqual(screen);
    expectValid(next);
  });
});

describe("createScreenFromTemplate — store targets", () => {
  const lead = leadStoreSizeId(specs, "android", "phone");
  const nonLead = listStoreTargets(specs, "android", "phone").find((target) => (
    target.id !== lead && target.width * 1920 === target.height * 1080
  ))!;

  it("requires store specs to resolve a target", () => {
    expect(() => createScreenFromTemplate(project(), "default", template({ targetId: lead }), "en"))
      .toThrow(`Template "feature" requires store specs for target "${lead}"`);
  });

  it("refuses an artboard whose aspect cannot export to the target", () => {
    expect(() => createScreenFromTemplate(
      project(), "default", template({ targetId: lead, artboard: { width: 1000, height: 1000 } }), "en", specs,
    )).toThrow();
  });

  it("materializes the lead target as an ordinary root screen", () => {
    const { project: next, screen } = createScreenFromTemplate(project(), "default", template({ targetId: lead }), "en", specs);
    expect(screensOf(next)).toEqual([screen]);
    expect(screen).not.toHaveProperty("storeTargetId");
    expectValid(next);
  });

  it("materializes a non-lead target as a fitted lead root plus the exact target variant", () => {
    expect(nonLead).toBeDefined();
    const exact = template({
      targetId: nonLead.id,
      artboard: { width: nonLead.width, height: nonLead.height },
    });
    const { project: next, screen } = createScreenFromTemplate(project(), "default", exact, "en", specs);
    const [root, variant] = screensOf(next);

    expect(screensOf(next)).toHaveLength(2);
    expect(variant).toEqual(screen);
    expect(screen).toMatchObject({
      variantOf: root!.id, storeTargetId: nonLead.id, artboard: { width: nonLead.width, height: nonLead.height },
    });
    expect(screen.elements.map(({ x }) => x)).toEqual([100, 600]);
    expect(root).toMatchObject({ artboard: { width: 1080, height: 1920 } });
    expect(root).not.toHaveProperty("storeTargetId");
    const scale = 1080 / nonLead.width;
    expect(root!.elements[1]).toMatchObject({ x: 600 * scale, width: 200 * scale });
    expectValid(next);
  });

  it("mirrors both the fitted root and the exact variant for an RTL locale", () => {
    const exact = template({ targetId: nonLead.id, artboard: { width: nonLead.width, height: nonLead.height } });
    const { project: next, screen } = createScreenFromTemplate(project("isolated", [rtlScreen()]), "default", exact, "ar", specs);
    const root = screensOf(next).find(({ id }) => id === screen.variantOf)!;
    expect(screen.direction).toBe("rtl");
    expect(root.direction).toBe("rtl");
    expect(screen.elements[1]!.x).toBe(nonLead.width - 600 - 200);
    const scale = 1080 / nonLead.width;
    expect(root.elements[1]!.x).toBeCloseTo(1080 - 600 * scale - 200 * scale, 6);
    expectValid(next);
  });

  it("creates a standalone exact screen when creation owns the pairing contract", () => {
    const exact = template({ targetId: nonLead.id, artboard: { width: nonLead.width, height: nonLead.height } });
    const { project: next, screen } = createScreenFromTemplate(project(), "default", exact, "en", specs, {
      exactTargetMode: "standalone",
    });
    expect(screensOf(next)).toEqual([screen]);
    expect(screen).toMatchObject({ storeTargetId: nonLead.id, artboard: { width: nonLead.width, height: nonLead.height } });
    expect(screen).not.toHaveProperty("variantOf");
    expectValid(next);
  });
});

describe("createScreensFromTemplatePack", () => {
  function pack(overrides: Partial<TemplatePack> = {}): TemplatePack {
    return {
      id: "story", name: "Story", description: "Two screens", platform: "android", device: "phone", style: "clean",
      screens: [template({ id: "first", name: "First" }), template({ id: "second", name: "Second" })],
      ...overrides,
    };
  }

  it("appends every pack screen in order with unique ids on repeat", () => {
    const once = createScreensFromTemplatePack(project(), "default", pack(), "en", specs);
    const twice = createScreensFromTemplatePack(once.project, "default", pack(), "en", specs);
    expect(once.screens.map(({ id }) => id)).toEqual(["first", "second"]);
    expect(twice.screens.map(({ id }) => id)).toEqual(["first-2", "second-2"]);
    expect(screensOf(twice.project).map(({ id }) => id)).toEqual(["first", "second", "first-2", "second-2"]);
    expectValid(twice.project);
  });

  it("refuses a panorama pack outside a connected layout and accepts it inside one", () => {
    expect(() => createScreensFromTemplatePack(project("isolated"), "default", pack({ panorama: true }), "en", specs))
      .toThrow(/spans screen edges/);
    const { project: next } = createScreensFromTemplatePack(project("connected"), "default", pack({ panorama: true }), "en", specs);
    expectValid(next);
  });

  it("rejects a pack whose screen leaves the pack family", () => {
    const mixed = pack({ screens: [template(), template({ id: "ipad", platform: "apple", device: "ipad" } as Partial<ScreenTemplate>)] });
    expect(() => createScreensFromTemplatePack(project(), "default", mixed, "en", specs)).toThrow(/expected android\/phone screen/);
  });

  it("fails without a partial project when a later screen is invalid", () => {
    const base = project();
    const snapshot = structuredClone(base);
    const broken = pack({
      screens: [
        template({ id: "first" }),
        template({
          id: "second",
          elements: [{ ...template().elements[0]!, fontFamily: "Missing" } as ScreenTemplate["elements"][number]],
        }),
      ],
    });
    expect(() => createScreensFromTemplatePack(base, "default", broken, "en", specs)).toThrow(/unregistered font/);
    expect(base).toEqual(snapshot);
  });
});
