// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  addScreenToProject,
  copyScreenInProject,
  ensureStoreTargetVariant,
  fillEmptyStoreTargetVariants,
  removeScreenFromProject,
  removeStoreTargetVariant,
  reorderScreenInProject,
  screenSetModeFor,
  setOutputFamilyScreenSetMode,
} from "./project-ops.js";
import { sampleProject } from "./project-ops-test-fixtures.js";
import { createTextElement } from "./factories.js";
import type { Element } from "./schema.js";

describe("project-ops", () => {
  it("creates an independent exact store-target variant without mutating the root", () => {
    const source = sampleProject();
    source.layouts[0]!.screens[0]!.elements = [{
      id: "headline", type: "text", x: 100, y: 200, width: 500, height: 100,
      rotation: 0, opacity: 1, locked: false, visible: true,
      content: "Hello", fontFamily: "Inter", size: 60, weight: 400,
      lineHeight: 1.2, letterSpacing: 0, align: "left", color: "#FFFFFF",
    }];
    const result = ensureStoreTargetVariant(source, "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    });

    expect(result.created).toBe(true);
    expect(source.layouts[0]!.screens).toHaveLength(2);
    expect(result.project.layouts[0]!.screens).toHaveLength(3);
    expect(result.variant).toMatchObject({
      name: "Hero", variantOf: "hero", storeTargetId: "6.5",
      artboard: { width: 1284, height: 2778 },
    });
    expect(result.variant.id).not.toBe("hero");
    expect(result.variant.elements[0]!.id).not.toBe("headline");
    expect(result.variant.elements[0]!.width).toBeLessThan(500);
    expect(source.layouts[0]!.screens[0]!.artboard).toEqual({ width: 1320, height: 2868 });

    const again = ensureStoreTargetVariant(result.project, "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    });
    expect(again.created).toBe(false);
    expect(again.variant.id).toBe(result.variant.id);
    expect(again.project).toBe(result.project);
  });

  it("defaults existing families to independent and reconciles every slot when synchronization is enabled", () => {
    const independent = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    expect(screenSetModeFor(independent.layouts[0]!, independent.layouts[0]!.screens[0]!))
      .toBe("independent");

    const synchronized = setOutputFamilyScreenSetMode(
      independent,
      "default",
      "hero",
      "synchronized",
    );
    const layout = synchronized.layouts[0]!;
    const roots = layout.screens.filter((screen) => screen.storeTargetId === undefined);
    const variants = layout.screens.filter((screen) => screen.storeTargetId === "6.5");

    expect(screenSetModeFor(layout, roots[0]!)).toBe("synchronized");
    expect(variants.map((screen) => screen.variantOf)).toEqual(roots.map((screen) => screen.id));
  });

  it("gives the screens that synchronization adds their own layer ids", () => {
    const source = sampleProject();
    const text = { ...createTextElement({}), id: "headline" };
    source.layouts[0]!.screens[0]!.elements = [text];
    source.layouts[0]!.screens[1]!.elements = [{ ...text, id: "details-headline" }];
    const sized = ensureStoreTargetVariant(source, "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    // Two spare exact sizes force a new primary screen; "details" has no exact size yet.
    sized.layouts[0]!.screens.push(...["spare-a", "spare-b"].map((id) => ({
      ...structuredClone(sized.layouts[0]!.screens[0]!),
      id,
      storeTargetId: "6.3",
      artboard: { width: 1206, height: 2622 },
      elements: [{ ...text, id: `${id}-headline` }],
    })), {
      ...structuredClone(sized.layouts[0]!.screens[0]!),
      id: "spare-c",
      storeTargetId: "6.3",
      artboard: { width: 1206, height: 2622 },
      elements: [{ ...text, id: "spare-c-headline" }],
    });

    const synchronized = setOutputFamilyScreenSetMode(sized, "default", "hero", "synchronized");
    const screens = synchronized.layouts[0]!.screens;
    const ids = screens.flatMap((screen) => screen.elements.map((element) => element.id));

    expect(screens.filter((screen) => screen.storeTargetId === undefined)).toHaveLength(3);
    expect(ids).toHaveLength(9);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("refuses a promotion size in a Sync sizes family and allows it in a Separate one", () => {
    const graphic = { id: "play-feature-graphic", width: 1024, height: 500, kind: "promotion" };
    const synchronized = setOutputFamilyScreenSetMode(sampleProject(), "default", "hero", "synchronized");
    expect(() => ensureStoreTargetVariant(synchronized, "default", "hero", graphic)).toThrow(/one image per listing/);

    const separate = ensureStoreTargetVariant(sampleProject(), "default", "hero", graphic);
    expect(separate.project.layouts[0]!.screens.filter(({ storeTargetId }) => storeTargetId === graphic.id)).toHaveLength(1);
    expect(() => ensureStoreTargetVariant(separate.project, "default", "details", graphic)).toThrow(/already has it/);
  });

  it("copies one synchronized logical slot through the core operation", () => {
    const independent = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const synchronized = setOutputFamilyScreenSetMode(
      independent,
      "default",
      "hero",
      "synchronized",
    );
    const sourceVariant = synchronized.layouts[0]!.screens.find((screen) =>
      screen.variantOf === "hero" && screen.storeTargetId === "6.5"
    )!;

    const result = copyScreenInProject(
      synchronized,
      "default",
      sourceVariant.id,
      "blank",
    );
    const layout = result.project.layouts[0]!;
    const roots = layout.screens.filter((screen) => screen.storeTargetId === undefined);
    const variants = layout.screens.filter((screen) => screen.storeTargetId === "6.5");
    const created = layout.screens.find((screen) => screen.id === result.createdScreenId)!;

    expect(roots).toHaveLength(3);
    expect(variants).toHaveLength(3);
    expect(variants.map((screen) => screen.variantOf)).toEqual(roots.map((screen) => screen.id));
    expect(created).toMatchObject({
      name: "Untitled",
      variantOf: roots.at(-1)!.id,
      storeTargetId: "6.5",
      background: { type: "solid", color: "#FFFFFF" },
      elements: [],
    });
  });

  it("preserves an extra independent exact-size slot without creating a primary slot", () => {
    const independent = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const extra = structuredClone(independent.layouts[0]!.screens.find(
      (screen) => screen.storeTargetId === "6.5",
    )!);
    extra.id = "standalone-small";
    extra.name = "Standalone small";
    delete extra.variantOf;
    independent.layouts[0]!.screens.push(extra);

    const removed = removeScreenFromProject(independent, "default", extra.id);

    expect(removed.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined))
      .toHaveLength(2);
    expect(removed.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "6.5"))
      .toHaveLength(1);
  });

  it("materializes missing primary slots when Keep 1:1 is enabled from a longer exact-size row", () => {
    const independent = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const firstExact = independent.layouts[0]!.screens.find(
      (screen) => screen.storeTargetId === "6.5",
    )!;
    const extra = structuredClone(firstExact);
    extra.id = "standalone-small";
    extra.name = "Standalone small";
    delete extra.variantOf;
    const secondExtra = structuredClone(firstExact);
    secondExtra.id = "standalone-small-2";
    secondExtra.name = "Standalone small 2";
    delete secondExtra.variantOf;
    independent.layouts[0]!.screens.push(extra, secondExtra);

    const synchronized = setOutputFamilyScreenSetMode(
      independent,
      "default",
      extra.id,
      "synchronized",
    );
    const layout = synchronized.layouts[0]!;
    const primaries = layout.screens.filter((screen) => screen.storeTargetId === undefined);
    const variants = layout.screens.filter((screen) => screen.storeTargetId === "6.5");

    expect(primaries).toHaveLength(3);
    expect(variants).toHaveLength(3);
    expect(variants.map((screen) => screen.variantOf))
      .toEqual(primaries.map((screen) => screen.id));
    expect(variants[1]).toMatchObject({ id: "standalone-small", name: "Standalone small" });
    expect(variants[2]).toMatchObject({ id: "standalone-small-2", name: "Standalone small 2" });
  });

  it("mirrors add, reorder, and delete across exact sizes only in synchronized mode", () => {
    let synchronized = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    synchronized = setOutputFamilyScreenSetMode(
      synchronized,
      "default",
      "hero",
      "synchronized",
    );
    synchronized = addScreenToProject(synchronized, "default", {
      id: "pricing",
      name: "Pricing",
      platform: "apple",
      device: "iphone",
      locale: "en",
      artboard: { width: 1320, height: 2868 },
    });

    let layout = synchronized.layouts[0]!;
    expect(layout.screens.filter((screen) => screen.storeTargetId === undefined)).toHaveLength(3);
    expect(layout.screens.filter((screen) => screen.storeTargetId === "6.5")).toHaveLength(3);

    synchronized = reorderScreenInProject(synchronized, "default", "pricing", 1);
    layout = synchronized.layouts[0]!;
    const roots = layout.screens.filter((screen) => screen.storeTargetId === undefined);
    const variants = layout.screens.filter((screen) => screen.storeTargetId === "6.5");
    expect(roots.map((screen) => screen.id)).toEqual(["pricing", "hero", "details"]);
    expect(variants.map((screen) => screen.variantOf)).toEqual(["pricing", "hero", "details"]);

    const pricingVariant = variants.find((screen) => screen.variantOf === "pricing")!;
    synchronized = reorderScreenInProject(synchronized, "default", pricingVariant.id, 3);
    layout = synchronized.layouts[0]!;
    expect(layout.screens.filter((screen) => screen.storeTargetId === undefined).map((screen) => screen.id))
      .toEqual(["hero", "details", "pricing"]);
    expect(layout.screens.filter((screen) => screen.storeTargetId === "6.5").map((screen) => screen.variantOf))
      .toEqual(["hero", "details", "pricing"]);

    const removed = removeScreenFromProject(synchronized, "default", pricingVariant.id);
    expect(removed.layouts[0]!.screens.some((screen) =>
      screen.id === "pricing" || screen.variantOf === "pricing"
    )).toBe(false);
  });

  it("removes an exact size from every slot in synchronized mode", () => {
    let synchronized = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    synchronized = setOutputFamilyScreenSetMode(
      synchronized,
      "default",
      "hero",
      "synchronized",
    );

    const removed = removeStoreTargetVariant(synchronized, "default", "hero", "6.5");
    expect(removed.layouts[0]!.screens.some((screen) => screen.storeTargetId === "6.5"))
      .toBe(false);
    expect(screenSetModeFor(removed.layouts[0]!, removed.layouts[0]!.screens[0]!))
      .toBe("synchronized");
  });
});

describe("fillEmptyStoreTargetVariants", () => {
  /** "hero" with two exact sizes: 6.5 has no layers, 6.1 keeps its own. */
  const withSizes = () => {
    let project = sampleProject();
    project.layouts[0]!.screens.find((screen) => screen.id === "hero")!.elements = [
      { ...createTextElement({}), id: "title" },
      {
        id: "group", type: "group", x: 40, y: 80, width: 400, height: 240, rotation: 0, opacity: 1,
        locked: false, visible: true, children: [{ ...createTextElement({}), id: "child" }],
      },
    ];
    for (const target of [{ id: "6.5", width: 1284, height: 2778 }, { id: "6.1", width: 660, height: 1434 }]) {
      project = ensureStoreTargetVariant(project, "default", "hero", target).project;
    }
    const screens = project.layouts[0]!.screens;
    screens.find((screen) => screen.id === "hero")!.background = { type: "solid", color: "#123456" };
    const size = (id: string) => screens.find((screen) => screen.variantOf === "hero" && screen.storeTargetId === id)!;
    const fitted = size("6.5").elements;
    size("6.5").elements = [];
    return { project, empty: size("6.5"), kept: size("6.1"), fitted };
  };
  const withoutIds = (elements: readonly Element[]) => JSON.parse(
    JSON.stringify(elements, (key, value) => key === "id" ? undefined : value),
  );

  it("fills only the sizes without layers, fitted like a newly created size", () => {
    const { project, empty, kept, fitted } = withSizes();
    const before = structuredClone(project);

    const result = fillEmptyStoreTargetVariants(project, "default", "hero");

    const screens = result.project.layouts[0]!.screens;
    const filled = screens.find((screen) => screen.id === empty.id)!;
    expect(result).toMatchObject({ filled: [empty.id], kept: [kept.id] });
    expect(fitted.length).toBeGreaterThan(0);
    expect(withoutIds(filled.elements)).toEqual(withoutIds(fitted));
    expect(filled).toMatchObject({
      variantOf: "hero", storeTargetId: "6.5", artboard: empty.artboard, background: { type: "solid", color: "#123456" },
    });
    const rootIds = new Set(screens.find((screen) => screen.id === "hero")!.elements.map(({ id }) => id));
    expect(filled.elements.some(({ id }) => rootIds.has(id))).toBe(false);
    expect(screens.filter((screen) => screen.id !== empty.id))
      .toEqual(before.layouts[0]!.screens.filter((screen) => screen.id !== empty.id));
    expect(project).toEqual(before);
  });

  it("accepts an exact-size screen of the slot and changes nothing when every size has layers", () => {
    const { project, empty, kept } = withSizes();
    const filled = fillEmptyStoreTargetVariants(project, "default", empty.id).project;

    const again = fillEmptyStoreTargetVariants(filled, "default", "hero");

    expect(again).toEqual({ project: filled, filled: [], kept: [empty.id, kept.id] });
  });

  it("rejects an unknown screen, a standalone size, and a primary screen without layers", () => {
    const { project, empty } = withSizes();
    expect(() => fillEmptyStoreTargetVariants(project, "default", "nope")).toThrow('Unknown screen "nope"');

    const root = project.layouts[0]!.screens.find((screen) => screen.id === "hero")!;
    root.elements = [];
    expect(() => fillEmptyStoreTargetVariants(project, "default", "hero"))
      .toThrow('Primary screen "hero" has no layers to copy');

    delete empty.variantOf;
    expect(() => fillEmptyStoreTargetVariants(project, "default", empty.id))
      .toThrow(`Screen "${empty.id}" is not paired with a primary screen`);
  });
});
