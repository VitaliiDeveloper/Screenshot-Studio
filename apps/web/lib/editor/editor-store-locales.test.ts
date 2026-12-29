// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it } from "vitest";
import { editorStore } from "./editor-store.js";
import { loadFixtureProject } from "./editor-store-test-fixtures.js";

describe("editorStore locale workspace (phase 4 slice 4)", () => {
  beforeEach(loadFixtureProject);

  it("selectLocale activates the first screen in that locale", () => {
    editorStore.getState().addLocale("en", "ar", "rtl");
    editorStore.getState().selectLocale("en");

    expect(editorStore.getState().activeScreenId).toBe("hero");
    editorStore.getState().selectLocale("ar");
    const active = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.id === editorStore.getState().activeScreenId);
    expect(active?.locale).toBe("ar");
  });

  it("adds an RTL locale with fresh ids and makes it active", () => {
    editorStore.getState().addLocale("en", "ar", "rtl");
    const state = editorStore.getState();
    const arabic = state.project!.layouts[0]!.screens.filter((screen) => screen.locale === "ar");

    expect([...new Set(state.project!.layouts[0]!.screens.map((screen) => screen.locale))])
      .toEqual(["en", "ar"]);
    expect(arabic).toHaveLength(2);
    expect(arabic.every((screen) => screen.direction === "rtl")).toBe(true);
    expect(arabic.map((screen) => screen.id)).not.toEqual(["hero", "second"]);
    expect(arabic.some((screen) => screen.id === state.activeScreenId)).toBe(true);
  });

  it("changes direction idempotently and removes a complete locale", () => {
    editorStore.getState().addLocale("en", "ar", "rtl");
    const rtl = structuredClone(editorStore.getState().project!);
    editorStore.getState().setLocaleDirection("ar", "rtl");
    expect(editorStore.getState().project).toEqual(rtl);

    editorStore.getState().setLocaleDirection("ar", "ltr");
    expect(editorStore.getState().project!.layouts[0]!.screens
      .filter((screen) => screen.locale === "ar")
      .every((screen) => screen.direction === "ltr")).toBe(true);

    editorStore.getState().removeLocale("ar");
    expect([...new Set(editorStore.getState().project!.layouts[0]!.screens.map((screen) => screen.locale))])
      .toEqual(["en"]);
    expect(editorStore.getState().activeScreenId).toBe("hero");
  });

  it("reorders locale screens by id without moving other locale slots", () => {
    editorStore.getState().addLocale("en", "ar", "ltr");
    const current = editorStore.getState().project!;
    const [enFirst, enSecond] = current.layouts[0]!.screens.filter((screen) => screen.locale === "en");
    const [arFirst, arSecond] = current.layouts[0]!.screens.filter((screen) => screen.locale === "ar");
    editorStore.getState().replaceProject({
      ...current,
      layouts: [{ ...current.layouts[0]!, screens: [enFirst!, arFirst!, enSecond!, arSecond!] }],
    });

    editorStore.getState().reorderScreens(arFirst!.id, arSecond!.id);

    expect(editorStore.getState().project!.layouts[0]!.screens.map((screen) => screen.id)).toEqual([
      enFirst!.id,
      arSecond!.id,
      enSecond!.id,
      arFirst!.id,
    ]);
  });

  it("keeps screen selection in the active locale after an interleaved deletion", () => {
    editorStore.getState().addLocale("en", "ar", "ltr");
    const current = editorStore.getState().project!;
    const [enFirst, enSecond] = current.layouts[0]!.screens.filter((screen) => screen.locale === "en");
    const [arFirst, arSecond] = current.layouts[0]!.screens.filter((screen) => screen.locale === "ar");
    editorStore.getState().replaceProject({
      ...current,
      layouts: [{ ...current.layouts[0]!, screens: [enFirst!, arFirst!, enSecond!, arSecond!] }],
    });
    editorStore.getState().selectScreen(enFirst!.id);

    editorStore.getState().removeScreen(enFirst!.id);

    expect(editorStore.getState().activeScreenId).toBe(enSecond!.id);
  });

  it("protects the final screen in a locale from screen-level removal", () => {
    editorStore.getState().addLocale("en", "ar", "rtl");
    const arabic = editorStore.getState().project!.layouts[0]!.screens
      .filter((screen) => screen.locale === "ar");
    editorStore.getState().removeScreen(arabic[1]!.id);
    const remaining = editorStore.getState().project!.layouts[0]!.screens
      .find((screen) => screen.locale === "ar")!;

    editorStore.getState().removeScreen(remaining.id);

    expect(editorStore.getState().project!.layouts[0]!.screens
      .filter((screen) => screen.locale === "ar"))
      .toEqual([remaining]);
    expect(editorStore.getState().project!.layouts[0]!.screens.some((screen) => screen.locale === "ar"))
      .toBe(true);
  });
});
