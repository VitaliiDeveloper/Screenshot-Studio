// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import { editorStore } from "./editor-store.js";
import { iphone65Target, loadFixtureProject, project } from "./editor-store-test-fixtures.js";

describe("editorStore screens (slice 4)", () => {
  beforeEach(loadFixtureProject);

  it("selectScreen sets active and clears selection", () => {
    editorStore.getState().select("headline");
    editorStore.getState().selectScreen("second");
    expect(editorStore.getState().activeScreenId).toBe("second");
    expect(editorStore.getState().selectedItems).toEqual([]);
  });

  it("addScreen duplicates the active screen with fresh ids, appended and active", () => {
    const before = editorStore.getState().project!.layouts[0]!.screens.length;
    editorStore.getState().addScreen();
    const screens = editorStore.getState().project!.layouts[0]!.screens;
    expect(screens).toHaveLength(before + 1);
    const added = screens[screens.length - 1]!;
    expect(added.id).not.toBe("hero");
    const addedEl = added.elements[0]!;
    expect(addedEl.id).not.toBe("headline"); // element id regenerated
    expect(addedEl.type === "text" && addedEl.content).toBe("Hello"); // content copied
    expect(editorStore.getState().activeScreenId).toBe(added.id);
  });

  it("addBlankScreen keeps the active output settings without copying layers", () => {
    editorStore.getState().addBlankScreen();
    const screens = editorStore.getState().project!.layouts[0]!.screens;
    const added = screens[screens.length - 1]!;
    expect(added).toMatchObject({
      name: "Untitled",
      platform: "apple",
      device: "iphone",
      locale: "en",
      artboard: { width: 660, height: 1434 },
      background: { type: "solid", color: "#FFFFFF" },
      elements: [],
    });
    expect(added.id).not.toBe("hero");
    expect(editorStore.getState().activeScreenId).toBe(added.id);
  });

  it("removeScreen deletes and reassigns active when the active screen goes", () => {
    editorStore.getState().removeScreen("hero"); // hero was active
    const screens = editorStore.getState().project!.layouts[0]!.screens;
    expect(screens.map((s) => s.id)).toEqual(["second"]);
    expect(editorStore.getState().activeScreenId).toBe("second");
  });

  it("removeScreen is a no-op on the last remaining screen", () => {
    editorStore.getState().removeScreen("second");
    editorStore.getState().removeScreen("hero"); // now the only one
    expect(editorStore.getState().project!.layouts[0]!.screens.map((s) => s.id)).toEqual(["hero"]);
  });
});

describe("editorStore screen editors (slice 5)", () => {
  beforeEach(loadFixtureProject);

  it("setBackground replaces the active screen's strict background", () => {
    editorStore.getState().setBackground({
      type: "linear-gradient", from: "#ABCDEF", to: "#123456", angle: 45,
    });
    const bg = editorStore.getState().project!.layouts[0]!.screens[0]!.background;
    expect(bg).toEqual({ type: "linear-gradient", from: "#ABCDEF", to: "#123456", angle: 45 });
  });

  it("resizeArtboard updates the active root and scales its composition", () => {
    editorStore.getState().resizeArtboard({ width: 1320, height: 2868 });
    expect(editorStore.getState().project!.layouts[0]!.screens[0]!.artboard)
      .toEqual({ width: 1320, height: 2868 });
    expect(editorStore.getState().project!.layouts[0]!.screens[0]!.elements[0])
      .toMatchObject({ x: 80, y: 200, width: 1160, height: 400, size: 144 });
  });

  it("resizeArtboard updates every master screen in the active output set", () => {
    editorStore.getState().resizeArtboard({ width: 1320, height: 2868 });
    expect(editorStore.getState().project!.layouts[0]!.screens[1]!.artboard)
      .toEqual({ width: 1320, height: 2868 });
  });

  it("resizeArtboard updates only the active store target output set", () => {
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    editorStore.getState().selectScreen("second");
    editorStore.getState().ensureStoreTargetVariant(iphone65Target());
    const before = editorStore.getState().project!;
    const originalRoots = structuredClone(
      before.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined),
    );
    const variant = before.layouts[0]!.screens.find(
      (screen) => screen.variantOf === "hero" && screen.storeTargetId === "6.5",
    )!;

    editorStore.getState().selectScreen(variant.id);
    editorStore.getState().resizeArtboard({ width: 642, height: 1389 });

    const resized = editorStore.getState().project!;
    const targetScreens = resized.layouts[0]!.screens.filter(
      (screen) => screen.storeTargetId === "6.5",
    );
    expect(targetScreens).toHaveLength(2);
    expect(targetScreens.every((screen) =>
      screen.artboard.width === 642 && screen.artboard.height === 1389
    )).toBe(true);
    expect(resized.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined))
      .toEqual(originalRoots);
  });
});

describe("editorStore connected workspace hardening (phase 6 slice 7)", () => {
  it("reorders only exact connected-group slots", () => {
    const connected = project();
    connected.layouts[0]!.mode = "connected";
    const unrelated: Project["layouts"][number]["screens"][number] = {
      id: "unrelated",
      name: "Unrelated",
      platform: "android",
      device: "phone",
      locale: "en",
      direction: "ltr",
      artboard: { width: 540, height: 960 },
      background: { type: "solid", color: "#222222" },
      elements: [],
    };
    connected.layouts[0]!.screens = [connected.layouts[0]!.screens[0]!, unrelated, connected.layouts[0]!.screens[1]!];
    editorStore.getState().load(connected);

    editorStore.getState().reorderScreens("hero", "second");
    expect(editorStore.getState().project!.layouts[0]!.screens.map((screen) => screen.id))
      .toEqual(["second", "unrelated", "hero"]);
  });
});
