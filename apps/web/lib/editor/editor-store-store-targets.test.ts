// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it } from "vitest";
import { parseProject, type Project } from "@screenshot-studio/core/model";
import { editorStore } from "./editor-store.js";
import { iphone65Target, loadFixtureProject, patchText } from "./editor-store-test-fixtures.js";

describe("editorStore store-target screens (slice 4)", () => {
  beforeEach(loadFixtureProject);

  it("addScreen duplicates the active target variant onto an available existing root", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const sourceVariant = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.variantOf === "hero" && screen.storeTargetId === "6.5")!;
    editorStore.getState().selectScreen(sourceVariant.id);
    const variantText = sourceVariant.elements[0]!;
    if (variantText.type !== "text") throw new Error("expected text variant element");
    patchText(variantText.id, { content: "Variant only" }, sourceVariant.id);

    editorStore.getState().addScreen();

    const state = editorStore.getState();
    const addedVariant = state.project!.layouts[0]!.screens
      .find((screen) => screen.id === state.activeScreenId)!;
    const addedRoot = state.project!.layouts[0]!.screens
      .find((screen) => screen.id === addedVariant.variantOf)!;
    expect(addedVariant).toMatchObject({
      name: "Hero copy",
      storeTargetId: "6.5",
      artboard: { width: 1284, height: 2778 },
    });
    expect(addedRoot).toMatchObject({
      id: "second",
      name: "Second",
      artboard: { width: 660, height: 1434 },
    });
    expect(addedRoot.variantOf).toBeUndefined();
    expect(addedRoot.storeTargetId).toBeUndefined();
    expect(addedVariant.elements[0]).toMatchObject({ type: "text", content: "Variant only" });
    expect(addedRoot.elements).toEqual([]);
    expect(addedVariant.elements[0]!.id).not.toBe(sourceVariant.elements[0]!.id);
    expect(state.project!.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined))
      .toHaveLength(2);
    expect(() => parseProject(state.project)).not.toThrow();
  });

  it("keeps four masters unchanged when adding a second blank screen to a one-screen variant", () => {
    editorStore.getState().addBlankScreen();
    editorStore.getState().addBlankScreen();
    const rootsBefore = editorStore.getState().project!.layouts[0]!.screens
      .filter((screen) => screen.storeTargetId === undefined);
    expect(rootsBefore).toHaveLength(4);
    const sourceRoot = rootsBefore[3]!;
    editorStore.getState().selectScreen(sourceRoot.id);
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const sourceVariant = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.variantOf === sourceRoot.id && screen.storeTargetId === "6.5")!;
    editorStore.getState().selectScreen(sourceVariant.id);

    editorStore.getState().addBlankScreen();

    const state = editorStore.getState();
    const addedVariant = state.project!.layouts[0]!.screens
      .find((screen) => screen.id === state.activeScreenId)!;
    const addedRoot = state.project!.layouts[0]!.screens
      .find((screen) => screen.id === addedVariant.variantOf)!;
    expect(addedVariant).toMatchObject({
      name: "Untitled",
      storeTargetId: "6.5",
      artboard: { width: 1284, height: 2778 },
      elements: [],
    });
    expect(addedRoot).toMatchObject({
      id: "hero",
      name: "Hero",
      artboard: { width: 660, height: 1434 },
    });
    expect(addedRoot.variantOf).toBeUndefined();
    expect(addedRoot.storeTargetId).toBeUndefined();
    expect(state.project!.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined))
      .toHaveLength(4);
    expect(state.project!.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "6.5"))
      .toHaveLength(2);
    expect(() => parseProject(state.project)).not.toThrow();
  });

  it("adds a standalone target screen after every existing primary has the active target variant", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    editorStore.getState().selectScreen("second");
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const sourceVariant = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.variantOf === "second" && screen.storeTargetId === "6.5")!;
    editorStore.getState().selectScreen(sourceVariant.id);

    editorStore.getState().addBlankScreen();

    const state = editorStore.getState();
    const roots = state.project!.layouts[0]!.screens.filter(
      (screen) => screen.storeTargetId === undefined,
    );
    const addedVariant = state.project!.layouts[0]!.screens
      .find((screen) => screen.id === state.activeScreenId)!;
    expect(roots).toHaveLength(2);
    expect(addedVariant).toMatchObject({
      name: "Untitled",
      storeTargetId: "6.5",
      elements: [],
    });
    expect(addedVariant.variantOf).toBeUndefined();
    expect(() => parseProject(state.project)).not.toThrow();
  });

  it("mirrors an added target slot only after Keep 1:1 is enabled", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const sourceVariant = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.variantOf === "hero" && screen.storeTargetId === "6.5")!;
    editorStore.getState().selectScreen(sourceVariant.id);
    editorStore.getState().setOutputFamilyScreenSetMode("synchronized");

    editorStore.getState().addBlankScreen();

    const state = editorStore.getState();
    const primaries = state.project!.layouts[0]!.screens.filter(
      (screen) => screen.storeTargetId === undefined,
    );
    const variants = state.project!.layouts[0]!.screens.filter(
      (screen) => screen.storeTargetId === "6.5",
    );
    expect(primaries).toHaveLength(3);
    expect(variants).toHaveLength(3);
    expect(variants.map((screen) => screen.variantOf))
      .toEqual(primaries.map((screen) => screen.id));
  });

  it("creates an independent target variant without leaving the active screen", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const created = editorStore.getState();
    const variant = created.project!.layouts[0]!.screens.find((screen) => screen.storeTargetId === "6.5")!;
    expect(variant).toMatchObject({ variantOf: "hero", artboard: { width: 1284, height: 2778 } });
    expect(created.project!.layouts[0]!.screens[0]!.artboard).toEqual({ width: 660, height: 1434 });
    expect(created.activeScreenId).toBe("hero");

    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    expect(editorStore.getState().project!.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "6.5")).toHaveLength(1);
    expect(editorStore.getState().activeScreenId).toBe("hero");

    editorStore.getState().selectScreen(variant.id);
    expect(editorStore.getState().activeScreenId).toBe(variant.id);

    editorStore.getState().removeStoreTargetVariant("hero", "6.5");
    expect(editorStore.getState().project!.layouts[0]!.screens).toHaveLength(2);
    expect(editorStore.getState().activeScreenId).toBe("hero");

    editorStore.getState().undo();
    expect(editorStore.getState().project!.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "6.5"))
      .toEqual([variant]);
  });

  it("creates and selects an independent store-output family without changing the source", () => {
    editorStore.getState().ensureStoreOutputFamily("windows", "desktop", {
      id: "4k", label: "Windows desktop 4K", width: 3840, height: 2160, orientation: "landscape",
    });
    const created = editorStore.getState();
    const windowsRoots = created.project!.layouts[0]!.screens.filter((screen) => screen.platform === "windows");
    expect(windowsRoots).toHaveLength(2);
    expect(windowsRoots.every((screen) =>
      screen.device === "desktop"
      && screen.variantOf === undefined
      && screen.artboard.width === 3840
      && screen.artboard.height === 2160
    )).toBe(true);
    expect(created.project!.layouts[0]!.screens.find((screen) => screen.id === "hero")!.artboard).toEqual({ width: 660, height: 1434 });
    expect(created.activeScreenId).toBe(windowsRoots[0]!.id);

    editorStore.getState().ensureStoreOutputFamily("windows", "desktop", {
      id: "4k", label: "Windows desktop 4K", width: 3840, height: 2160, orientation: "landscape",
    });
    expect(editorStore.getState().project!.layouts[0]!.screens.filter((screen) => screen.platform === "windows")).toHaveLength(2);

    editorStore.getState().removeStoreOutputFamily(windowsRoots[0]!.id);
    expect(editorStore.getState().project!.layouts[0]!.screens.some((screen) => screen.platform === "windows")).toBe(false);
    editorStore.getState().undo();
    expect(editorStore.getState().project!.layouts[0]!.screens.filter((screen) => screen.platform === "windows"))
      .toEqual(windowsRoots);
  });

  it("creates and selects a watchOS family with 3.5x custom masters", () => {
    editorStore.getState().ensureStoreOutputFamily("apple", "watchos", {
      id: "ultra-3",
      label: "Apple Watch Ultra 3 (lead)",
      width: 422,
      height: 514,
      orientation: "portrait",
    });

    const state = editorStore.getState();
    const watchRoots = state.project!.layouts[0]!.screens.filter((screen) =>
      screen.device === "watchos" && screen.variantOf === undefined,
    );
    expect(watchRoots).toHaveLength(2);
    expect(watchRoots.every((screen) =>
      screen.artboard.width === 1477 && screen.artboard.height === 1799
    )).toBe(true);
    expect(state.activeScreenId).toBe(watchRoots[0]!.id);
    expect(state.project!.layouts[0]!.screens.find((screen) => screen.id === "hero")!.artboard)
      .toEqual({ width: 660, height: 1434 });

    editorStore.getState().ensureStoreTargetVariant({
      id: "series-11",
      label: "Apple Watch Series 11",
      width: 416,
      height: 496,
      orientation: "portrait",
    });
    const variant = editorStore.getState().project!.layouts[0]!.screens.find((screen) =>
      screen.variantOf === watchRoots[0]!.id && screen.storeTargetId === "series-11"
    );
    expect(variant?.artboard).toEqual({ width: 1456, height: 1736 });
  });

  it("reorders variants only inside the visible platform/device target layer", () => {
    const current = editorStore.getState().project!;
    const heroVariant: Project["layouts"][number]["screens"][number] = {
      ...structuredClone(current.layouts[0]!.screens[0]!),
      id: "hero-65",
      platform: "apple",
      device: "iphone",
      variantOf: "hero",
      storeTargetId: "6.5",
    };
    const secondVariant: Project["layouts"][number]["screens"][number] = {
      ...structuredClone(current.layouts[0]!.screens[1]!),
      id: "second-65",
      platform: "apple",
      device: "iphone",
      variantOf: "second",
      storeTargetId: "6.5",
    };
    const ipadRoot: Project["layouts"][number]["screens"][number] = {
      ...structuredClone(current.layouts[0]!.screens[0]!),
      id: "ipad-root",
      platform: "apple",
      device: "ipad",
    };
    const ipadVariant: Project["layouts"][number]["screens"][number] = {
      ...structuredClone(ipadRoot),
      id: "ipad-65",
      platform: "apple",
      device: "ipad",
      variantOf: "ipad-root",
      storeTargetId: "6.5",
    };
    editorStore.getState().replaceProject({
      ...current,
      layouts: [{
        ...current.layouts[0]!,
        screens: [current.layouts[0]!.screens[0]!, current.layouts[0]!.screens[1]!, heroVariant, ipadRoot, ipadVariant, secondVariant],
      }],
    });

    editorStore.getState().reorderScreens("hero-65", "second-65");

    expect(editorStore.getState().project!.layouts[0]!.screens.map((screen) => screen.id)).toEqual([
      "hero", "second", "second-65", "ipad-root", "ipad-65", "hero-65",
    ]);
  });
});
