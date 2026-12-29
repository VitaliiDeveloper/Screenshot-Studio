// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { DEFAULT_STORE_SPECS, artboardTargetStatus, findStoreTarget, leadStoreSizeId } from "@screenshot-studio/core/export";
import { Project, deviceFramePreset, parseProject, type Project as ProjectModel } from "@screenshot-studio/core/model";
import { planAddedScreens, planRefreshedReferences } from "./planners.js";
import type { DiscoveredCapture } from "./types.js";

const OLD_DIGEST = "aaaaaaaaaaaa1111";
const NEW_DIGEST = "bbbbbbbbbbbb2222";

function capture(overrides: Partial<DiscoveredCapture> = {}): DiscoveredCapture {
  return {
    sourcePath: "screenshots/apple/iphone/en/01.png",
    platform: "apple",
    device: "iphone",
    locale: "en",
    filename: "01.png",
    width: 1320,
    height: 2868,
    digest: NEW_DIGEST,
    bytes: new Uint8Array([1, 2, 3]),
    ...overrides,
  } as DiscoveredCapture;
}

function project(elements: unknown[] = [], extraScreens: unknown[] = []): ProjectModel {
  return Project.parse({
    meta: { name: "Planner", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Campaign",
      mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1320, height: 2868 },
        background: { type: "solid", color: "#000000" },
        elements,
      }, ...extraScreens],
    }],
  });
}

function shotAt(id: string, assetUrl: string) {
  return { id, type: "screenshot", x: 0, y: 0, width: 100, height: 200, assetUrl };
}

describe("planAddedScreens", () => {
  it("adds one schema-valid screen per capture with a full-bleed screenshot named by capture key", () => {
    const parts = planAddedScreens(project(), "default", [capture()], DEFAULT_STORE_SPECS);

    expect(parts.screens).toEqual([{
      sourcePath: "screenshots/apple/iphone/en/01.png",
      screenId: "apple-iphone-en-01",
      elementId: "apple-iphone-en-01-screenshot",
      resourcePath: "assets/imports/apple-iphone-en-01-bbbbbbbbbbbb.png",
      platform: "apple",
      device: "iphone",
      locale: "en",
      width: 1320,
      height: 2868,
    }]);
    const screen = parts.project.layouts[0]!.screens[1]!;
    expect(screen).toMatchObject({
      id: "apple-iphone-en-01",
      locale: "en",
      artboard: { width: 1320, height: 2868 },
      elements: [{
        id: "apple-iphone-en-01-screenshot",
        type: "screenshot",
        x: 0, y: 0, width: 1320, height: 2868,
        assetUrl: "assets/imports/apple-iphone-en-01-bbbbbbbbbbbb.png",
      }],
    });
    expect(screen.name).toMatch(/ · en · 01$/u);
    expect(parts).toMatchObject({ refreshes: [], unchanged: [], warnings: [], invalidEntries: [] });
    expect(() => parseProject(structuredClone(parts.project))).not.toThrow();
  });

  it("copies capture bytes into the planned resource instead of aliasing the discovery buffer", () => {
    const source = capture();
    const parts = planAddedScreens(project(), "default", [source], DEFAULT_STORE_SPECS);
    const resource = parts.captureResources[0]!;
    expect(resource).toMatchObject({
      sourcePath: source.sourcePath,
      destinationPath: "assets/imports/apple-iphone-en-01-bbbbbbbbbbbb.png",
      digest: NEW_DIGEST,
    });
    expect(Array.from(resource.bytes)).toEqual([1, 2, 3]);
    source.bytes[0] = 9;
    expect(resource.bytes[0]).toBe(1);
  });

  it("suffixes a colliding screen id but keeps the resource named by capture key for refresh", () => {
    const base = project([], [{
      id: "apple-iphone-en-01", name: "Taken", platform: "apple", device: "iphone", locale: "en",
      direction: "ltr", artboard: { width: 1320, height: 2868 }, background: { type: "solid", color: "#000000" },
      elements: [],
    }]);
    const parts = planAddedScreens(base, "default", [capture()], DEFAULT_STORE_SPECS);
    expect(parts.screens[0]).toMatchObject({
      screenId: "apple-iphone-en-01-2",
      elementId: "apple-iphone-en-01-2-screenshot",
      resourcePath: "assets/imports/apple-iphone-en-01-bbbbbbbbbbbb.png",
    });
  });

  it("inherits an existing RTL locale direction for the new screen", () => {
    const base = project([], [{
      id: "hero-ar", name: "Hero AR", platform: "apple", device: "iphone", locale: "ar",
      direction: "rtl", artboard: { width: 1320, height: 2868 }, background: { type: "solid", color: "#000000" },
      elements: [],
    }]);
    const parts = planAddedScreens(base, "default", [capture({
      sourcePath: "screenshots/apple/iphone/ar/01.png", locale: "ar",
    })], DEFAULT_STORE_SPECS);
    const added = parts.project.layouts[0]!.screens.find((screen) => screen.id === parts.screens[0]!.screenId);
    expect(added).toMatchObject({ locale: "ar", direction: "rtl" });
  });

  it("rejects every repeat of a capture key and captures the layout already uses, adding the rest", () => {
    const base = project([shotAt("old", `assets/imports/apple-iphone-en-02-${OLD_DIGEST.slice(0, 12)}.png`)]);
    const parts = planAddedScreens(base, "default", [
      capture(),
      capture({ sourcePath: "screenshots/apple/iphone/en/01 copy/01.png" }),
      capture({ sourcePath: "screenshots/apple/iphone/en/02.png", filename: "02.png" }),
      capture({ sourcePath: "screenshots/apple/iphone/en/03.png", filename: "03.png" }),
    ], DEFAULT_STORE_SPECS);

    expect(parts.invalidEntries.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: "duplicate-capture-key", path: "screenshots/apple/iphone/en/01 copy/01.png" },
      { code: "duplicate-capture-key", path: "screenshots/apple/iphone/en/02.png" },
    ]);
    expect(parts.screens.map(({ sourcePath }) => sourcePath)).toEqual([
      "screenshots/apple/iphone/en/01.png",
      "screenshots/apple/iphone/en/03.png",
    ]);
    expect(parts.captureResources).toHaveLength(2);
  });

  it("plans one resource per added screen, even for captures with identical bytes", () => {
    const parts = planAddedScreens(project(), "default", [
      capture(),
      capture({ sourcePath: "screenshots/apple/iphone/en/02.png", filename: "02.png" }),
    ], DEFAULT_STORE_SPECS);

    expect(parts.captureResources.map(({ sourcePath, destinationPath }) => ({ sourcePath, destinationPath })))
      .toEqual(parts.screens.map(({ sourcePath, resourcePath }) => ({ sourcePath, destinationPath: resourcePath })));
    expect(new Set(parts.captureResources.map(({ destinationPath }) => destinationPath)).size).toBe(2);
    expect(parts.captureResources[0]!.digest).toBe(parts.captureResources[1]!.digest);
  });

  it("leaves the base project untouched", () => {
    const base = project();
    const snapshot = structuredClone(base);
    planAddedScreens(base, "default", [capture()], DEFAULT_STORE_SPECS);
    expect(base).toEqual(snapshot);
  });

  it("returns the base project unchanged for no captures", () => {
    const base = project();
    const parts = planAddedScreens(base, "default", [], DEFAULT_STORE_SPECS);
    expect(parts.project).toBe(base);
    expect(parts.screens).toEqual([]);
  });

  // Android phones capture at 20:9, and Google Play takes at most 2:1: such a capture as the
  // artboard fails export, so it goes whole into a phone frame on the lead-size artboard.
  it("frames an Android capture taller than the lead size on an artboard that exports exactly", () => {
    const tall = capture({
      sourcePath: "screenshots/android/phone/en/01.png", platform: "android", device: "phone", width: 1080, height: 2424,
    } as Partial<DiscoveredCapture>);
    const lead = findStoreTarget(DEFAULT_STORE_SPECS, "android", "phone", leadStoreSizeId(DEFAULT_STORE_SPECS, "android", "phone"));

    const parts = planAddedScreens(project(), "default", [tall], DEFAULT_STORE_SPECS);

    const screen = parseProject(parts.project).layouts[0]!.screens[1]!;
    expect(screen.artboard).toEqual({ width: 1080, height: 1920 });
    expect(artboardTargetStatus(screen.artboard, lead)).toEqual({ kind: "exact", pixelRatio: 1 });
    expect(screen.elements).toEqual([expect.objectContaining({
      id: parts.screens[0]!.elementId,
      type: "device-frame",
      deviceType: "phone-pinhole-dark",
      fit: "contain",
      assetUrl: parts.screens[0]!.resourcePath,
    })]);
    const frame = screen.elements[0]!;
    expect(frame.width / frame.height).toBeCloseTo(deviceFramePreset("phone-pinhole-dark").recipe.spec.aspectRatio, 2);
    expect(frame.x).toBeGreaterThan(0);
    expect(frame.y).toBeGreaterThan(0);
    expect(frame.x + frame.width).toBeLessThan(1080);
    expect(frame.y + frame.height).toBeLessThan(1920);
    expect(Math.abs(frame.x * 2 + frame.width - 1080)).toBeLessThanOrEqual(1);
  });

  it("keeps the capture size as the artboard when the capture is not taller than the lead size", () => {
    for (const [width, height] of [[1080, 1920], [2160, 3840], [1000, 1000]] as const) {
      const parts = planAddedScreens(project(), "default", [capture({
        sourcePath: "screenshots/android/phone/en/01.png", platform: "android", device: "phone", width, height,
      } as Partial<DiscoveredCapture>)], DEFAULT_STORE_SPECS);

      expect(parts.project.layouts[0]!.screens[1]).toMatchObject({
        artboard: { width, height },
        elements: [{ type: "screenshot", x: 0, y: 0, width, height }],
      });
    }
  });
});

describe("planRefreshedReferences", () => {
  const oldPath = `assets/imports/apple-iphone-en-01-${OLD_DIGEST.slice(0, 12)}.png`;
  const newPath = `assets/imports/apple-iphone-en-01-${NEW_DIGEST.slice(0, 12)}.png`;

  it("rewrites every reference to an older resource of the same capture key", () => {
    const base = project([shotAt("shot", oldPath), shotAt("other", "assets/unrelated.png")], [{
      id: "detail", name: "Detail", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
      artboard: { width: 1320, height: 2868 }, background: { type: "solid", color: "#000000" },
      elements: [{ id: "frame", type: "device-frame", x: 0, y: 0, width: 400, height: 860, deviceType: "iphone", assetUrl: oldPath }],
    }]);
    const parts = planRefreshedReferences(base, "default", [capture()]);

    expect(parts.refreshes).toEqual([{
      sourcePath: "screenshots/apple/iphone/en/01.png",
      captureKey: "apple-iphone-en-01",
      resourcePath: newPath,
      previousPaths: [oldPath],
      references: [{ screenId: "hero", elementId: "shot" }, { screenId: "detail", elementId: "frame" }],
    }]);
    expect(parts.captureResources).toMatchObject([{ destinationPath: newPath, digest: NEW_DIGEST }]);
    const [hero, detail] = parts.project.layouts[0]!.screens;
    expect(hero!.elements.map((element) => "assetUrl" in element && element.assetUrl)).toEqual([newPath, "assets/unrelated.png"]);
    expect(detail!.elements[0]).toMatchObject({ assetUrl: newPath });
    expect(parts.screens).toEqual([]);
    expect(() => parseProject(structuredClone(parts.project))).not.toThrow();
  });

  it("merges several stale digests and reports only the references that change", () => {
    const thirdPath = "assets/imports/apple-iphone-en-01-cccccccccccc.png";
    const base = project([shotAt("a", thirdPath), shotAt("b", oldPath), shotAt("c", newPath)]);
    const parts = planRefreshedReferences(base, "default", [capture()]);
    expect(parts.refreshes[0]).toMatchObject({
      previousPaths: [oldPath, thirdPath],
      references: [{ screenId: "hero", elementId: "a" }, { screenId: "hero", elementId: "b" }],
    });
    expect(parts.project.layouts[0]!.screens[0]!.elements.map((element) => "assetUrl" in element && element.assetUrl))
      .toEqual([newPath, newPath, newPath]);
  });

  it("reports an already current capture as unchanged without copying it", () => {
    const base = project([shotAt("shot", newPath)]);
    const parts = planRefreshedReferences(base, "default", [capture()]);
    expect(parts.unchanged).toEqual(["screenshots/apple/iphone/en/01.png"]);
    expect(parts.refreshes).toEqual([]);
    expect(parts.captureResources).toEqual([]);
    expect(parts.project).toBe(base);
  });

  it("warns about a capture no screen uses instead of adding it", () => {
    const base = project([shotAt("shot", oldPath)]);
    const parts = planRefreshedReferences(base, "default", [capture({
      sourcePath: "screenshots/apple/iphone/en/09.png", filename: "09.png",
    })]);
    expect(parts.warnings).toEqual([{
      code: "unmatched-capture",
      path: "screenshots/apple/iphone/en/09.png",
      message: expect.stringContaining(`No screen in "Campaign" uses capture "apple-iphone-en-09"`),
    }]);
    expect(parts.project).toBe(base);
  });

  it("does not treat a longer capture key sharing the prefix as the same capture", () => {
    const base = project([shotAt("shot", `assets/imports/apple-iphone-en-01-extra-${OLD_DIGEST.slice(0, 12)}.png`)]);
    const parts = planRefreshedReferences(base, "default", [capture()]);
    expect(parts.refreshes).toEqual([]);
    expect(parts.warnings.map(({ code }) => code)).toEqual(["unmatched-capture"]);
  });

  it("keeps the base project when any capture key repeats", () => {
    const base = project([shotAt("shot", oldPath)]);
    const parts = planRefreshedReferences(base, "default", [
      capture(),
      capture({ sourcePath: "screenshots/apple/iphone/en/again/01.png" }),
    ]);
    expect(parts.invalidEntries.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: "duplicate-capture-key", path: "screenshots/apple/iphone/en/again/01.png" },
    ]);
    expect(parts.project).toBe(base);
  });
});
