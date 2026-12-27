// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  addScreenToProject,
  ensureStoreOutputFamily,
  ensureStoreTargetVariant,
  removeScreenFromProject,
  removeStoreOutputFamily,
  removeStoreTargetVariant,
  resizeStoreOutputArtboards,
  screenSetModeFor,
} from "./project-ops.js";
import { sampleProject } from "./project-ops-test-fixtures.js";

describe("project-ops", () => {
  it("creates one separate store-output family with synchronized slots and reopens it idempotently", () => {
    const source = sampleProject();
    source.layouts[0]!.screens[0]!.elements = [{
      id: "shape", type: "shape", x: 100, y: 200, width: 500, height: 100,
      rotation: 0, opacity: 1, locked: false, visible: true,
      kind: "rect", fill: "#FFFFFF", radius: 20,
    }];
    const result = ensureStoreOutputFamily(source, "default", "hero", "apple", "ipad", {
      id: "13", width: 2064, height: 2752,
    });

    expect(result.created).toBe(true);
    expect(source.layouts[0]!.screens).toHaveLength(2);
    const ipadRoots = result.project.layouts[0]!.screens.filter((screen) =>
      screen.platform === "apple" && screen.device === "ipad",
    );
    expect(ipadRoots).toHaveLength(2);
    expect(ipadRoots.map((screen) => screen.name)).toEqual(["Hero", "Details"]);
    expect(ipadRoots.every((screen) =>
      screen.variantOf === undefined
      && screen.storeTargetId === undefined
      && screen.artboard.width === 2064
      && screen.artboard.height === 2752
      && !["hero", "details"].includes(screen.id)
    )).toBe(true);
    expect(ipadRoots[0]!.elements[0]!.id).not.toBe("shape");
    expect(source.layouts[0]!.screens[0]!.artboard).toEqual({ width: 1320, height: 2868 });
    expect(screenSetModeFor(result.project.layouts[0]!, ipadRoots[0]!)).toBe("synchronized");
    expect(result.project.layouts[0]!.screenSetPolicies).toContainEqual({
      platform: "apple", device: "ipad", locale: "en", mode: "synchronized",
    });

    const again = ensureStoreOutputFamily(result.project, "default", "hero", "apple", "ipad", {
      id: "13", width: 2064, height: 2752,
    });
    expect(again.created).toBe(false);
    expect(again.firstScreen.id).toBe(ipadRoots[0]!.id);
    expect(again.project).toBe(result.project);
  });

  it("removes a complete output family but preserves the last family for a locale", () => {
    const created = ensureStoreOutputFamily(sampleProject(), "default", "hero", "apple", "ipad", {
      id: "13", width: 2064, height: 2752,
    });
    const withVariant = ensureStoreTargetVariant(
      created.project,
      "default",
      created.firstScreen.id,
      { id: "11", width: 1668, height: 2420 },
    ).project;

    const removed = removeStoreOutputFamily(
      withVariant,
      "default",
      created.firstScreen.id,
    );
    expect(removed.layouts[0]!.screens.every((screen) => screen.device === "iphone")).toBe(true);
    expect(removed.layouts[0]!.screenSetPolicies ?? []).not.toContainEqual(expect.objectContaining({
      platform: "apple", device: "ipad", locale: "en",
    }));
    expect(() => removeStoreOutputFamily(removed, "default", "hero"))
      .toThrow(/last output family/);
  });

  it("removes an output family only from the source locale", () => {
    const created = ensureStoreOutputFamily(sampleProject(), "default", "hero", "apple", "ipad", {
      id: "13", width: 2064, height: 2752,
    });
    const frenchIpad = {
      ...structuredClone(created.firstScreen),
      id: "ipad-fr",
      locale: "fr",
    };
    const withFrench = {
      ...created.project,
      layouts: [{
        ...created.project.layouts[0]!,
        screens: [...created.project.layouts[0]!.screens, frenchIpad],
      }],
    };

    const removed = removeStoreOutputFamily(
      withFrench,
      "default",
      created.firstScreen.id,
    );

    expect(removed.layouts[0]!.screens).toContainEqual(frenchIpad);
    expect(removed.layouts[0]!.screens.some((screen) => (
      screen.device === "ipad" && screen.locale === "en"
    ))).toBe(false);
  });

  it("creates new watchOS output families with 3.5x custom masters", () => {
    const source = sampleProject();
    const result = ensureStoreOutputFamily(source, "default", "hero", "apple", "watchos", {
      id: "ultra-3", width: 422, height: 514,
    });

    const watchRoots = result.project.layouts[0]!.screens.filter((screen) =>
      screen.platform === "apple"
      && screen.device === "watchos"
      && screen.variantOf === undefined,
    );
    expect(result.created).toBe(true);
    expect(watchRoots).toHaveLength(2);
    expect(watchRoots.every((screen) =>
      screen.storeTargetId === undefined
      && screen.artboard.width === 1477
      && screen.artboard.height === 1799
    )).toBe(true);
    expect(source.layouts[0]!.screens.map((screen) => screen.artboard)).toEqual([
      { width: 1320, height: 2868 },
      { width: 1320, height: 2868 },
    ]);

    const variant = ensureStoreTargetVariant(result.project, "default", watchRoots[0]!.id, {
      id: "series-11", width: 416, height: 496,
    }).variant;
    expect(variant).toMatchObject({
      variantOf: watchRoots[0]!.id,
      storeTargetId: "series-11",
      artboard: { width: 1456, height: 1736 },
    });
  });

  it("reuses an existing target output set size for newly added variants", () => {
    const family = ensureStoreOutputFamily(sampleProject(), "default", "hero", "apple", "watchos", {
      id: "ultra-3", width: 422, height: 514,
    });
    const watchRoots = family.project.layouts[0]!.screens.filter((screen) =>
      screen.platform === "apple"
      && screen.device === "watchos"
      && screen.variantOf === undefined
    );
    const first = ensureStoreTargetVariant(family.project, "default", watchRoots[0]!.id, {
      id: "series-11", width: 416, height: 496,
    });
    const resized = resizeStoreOutputArtboards(first.project, "default", first.variant.id, {
      width: 832,
      height: 992,
    });

    const second = ensureStoreTargetVariant(resized, "default", watchRoots[1]!.id, {
      id: "series-11", width: 416, height: 496,
    });

    expect(second.variant.artboard).toEqual({ width: 832, height: 992 });
  });

  it("derives watchOS masters from the supplied lead dimensions", () => {
    const result = ensureStoreOutputFamily(sampleProject(), "default", "hero", "apple", "watchos", {
      id: "custom-watch-lead", width: 400, height: 500,
    });

    expect(result.firstScreen.artboard).toEqual({ width: 1400, height: 1750 });
  });

  it("rejects watchOS lead dimensions that cannot produce an integer 3.5x master", () => {
    const source = sampleProject();

    expect(() => ensureStoreOutputFamily(source, "default", "hero", "apple", "watchos", {
      id: "fractional-watch-lead", width: 401, height: 501,
    })).toThrow(/derived artboard must use integer dimensions/);
    expect(source.layouts[0]!.screens).toHaveLength(2);
  });

  it("rejects watchOS variant dimensions that cannot produce an integer 3.5x artboard", () => {
    const family = ensureStoreOutputFamily(sampleProject(), "default", "hero", "apple", "watchos", {
      id: "ultra-3", width: 422, height: 514,
    });
    const before = family.project;

    expect(() => ensureStoreTargetVariant(before, "default", family.firstScreen.id, {
      id: "fractional-watch-target", width: 401, height: 501,
    })).toThrow(/derived artboard must use integer dimensions/);
    expect(before.layouts[0]!.screens).toHaveLength(4);
  });

  it("reopens an existing fixed watchOS family without resizing it", () => {
    const source = sampleProject();
    source.layouts[0]!.screens.push({
      ...structuredClone(source.layouts[0]!.screens[0]!),
      id: "existing-watch",
      platform: "apple",
      device: "watchos",
      artboard: { width: 422, height: 514 },
      elements: [],
    });

    const result = ensureStoreOutputFamily(source, "default", "hero", "apple", "watchos", {
      id: "ultra-3", width: 422, height: 514,
    });

    expect(result.created).toBe(false);
    expect(result.project).toBe(source);
    expect(result.firstScreen.id).toBe("existing-watch");
    expect(result.firstScreen.artboard).toEqual({ width: 422, height: 514 });
  });

  it("removes one target variant and preserves independent exact screens when their primary is removed", () => {
    const first = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const withoutVariant = removeStoreTargetVariant(first, "default", "hero", "6.5");
    expect(withoutVariant.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["hero", "details"]);

    const recreated = ensureStoreTargetVariant(first, "default", "details", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const withoutRoot = removeScreenFromProject(recreated, "default", "details");
    expect(withoutRoot.layouts[0]!.screens).toHaveLength(3);
    const detached = withoutRoot.layouts[0]!.screens.find((screen) =>
      screen.storeTargetId === "6.5" && screen.name === "Details"
    )!;
    expect(detached.variantOf).toBeUndefined();

    const cascaded = removeScreenFromProject(recreated, "default", "details", {
      cascadeVariants: true,
    });
    expect(cascaded.layouts[0]!.screens).toHaveLength(2);
    expect(cascaded.layouts[0]!.screens.every((screen) =>
      screen.id === "hero" || screen.variantOf === "hero"
    )).toBe(true);
  });

  it("removes the complete independent exact-size row", () => {
    const first = ensureStoreTargetVariant(sampleProject(), "default", "hero", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const second = ensureStoreTargetVariant(first, "default", "details", {
      id: "6.5", width: 1284, height: 2778,
    }).project;
    const exact = second.layouts[0]!.screens.find((screen) => screen.storeTargetId === "6.5")!;
    const standalone = structuredClone(exact);
    standalone.id = "standalone-small";
    delete standalone.variantOf;
    second.layouts[0]!.screens.push(standalone);

    const removed = removeStoreTargetVariant(second, "default", "hero", "6.5");

    expect(removed.layouts[0]!.screens.some((screen) => screen.storeTargetId === "6.5"))
      .toBe(false);
    expect(removed.layouts[0]!.screens.map((screen) => screen.id)).toEqual(["hero", "details"]);
  });

  it("refuses to remove the last root screen for one locale", () => {
    const withUkrainian = addScreenToProject(sampleProject(), "default", {
      id: "uk-root",
      platform: "apple",
      device: "iphone",
      locale: "uk",
      artboard: { width: 1320, height: 2868 },
    });

    expect(() => removeScreenFromProject(withUkrainian, "default", "uk-root"))
      .toThrow('Cannot remove the last root screen for locale "uk"');
    expect(removeScreenFromProject(withUkrainian, "default", "details").layouts[0]!.screens.map((screen) => screen.id))
      .toContain("uk-root");
  });
});
