// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  ensureStoreTargetVariant,
  resizeScreenArtboard,
  resizeStoreOutputArtboards,
} from "./project-ops.js";
import { sampleProject } from "./project-ops-test-fixtures.js";

describe("project-ops", () => {
  it("resizes one screen artboard and its composition atomically", () => {
    const source = sampleProject();
    source.layouts[0]!.screens[0]!.artboard = { width: 660, height: 1434 };
    source.layouts[0]!.screens[0]!.elements = [{
      id: "headline", type: "text", x: 40, y: 100, width: 580, height: 200,
      rotation: 0, opacity: 1, locked: false, visible: true,
      content: "Hello", fontFamily: "Inter", size: 72, weight: 400,
      lineHeight: 1.2, letterSpacing: 2, align: "left", color: "#FFFFFF",
      shadow: { color: "#000000", blur: 4, offsetX: -3, offsetY: 5, opacity: 0.8 },
    }, {
      id: "card", type: "shape", x: 20, y: 40, width: 100, height: 80,
      rotation: 0, opacity: 1, locked: false, visible: true,
      kind: "rect", fill: "#FFFFFF", radius: 6,
      stroke: { color: "#000000", width: 6 },
    }];

    const resized = resizeScreenArtboard(source, "default", "hero", { width: 1320, height: 2868 });

    expect(source.layouts[0]!.screens[0]!.artboard).toEqual({ width: 660, height: 1434 });
    expect(resized.layouts[0]!.screens[0]!.artboard).toEqual({ width: 1320, height: 2868 });
    expect(resized.layouts[0]!.screens[0]!.elements[0]).toMatchObject({
      x: 80, y: 200, width: 1160, height: 400, size: 144, letterSpacing: 4,
      shadow: { blur: 8, offsetX: -6, offsetY: 10 },
    });
    expect(resized.layouts[0]!.screens[0]!.elements[1]).toMatchObject({
      x: 40, y: 80, width: 200, height: 160, radius: 12,
      stroke: { width: 12 },
    });
    expect(resized.layouts[0]!.screens[1]).toEqual(source.layouts[0]!.screens[1]);
  });

  it("scales render-bearing effects with an artboard fit", () => {
    const source = sampleProject();
    source.layouts[0]!.screens[0]!.artboard = { width: 100, height: 100 };
    source.layouts[0]!.screens[0]!.elements = [
      {
        id: "headline", type: "text", x: 10, y: 10, width: 80, height: 20,
        rotation: 0, opacity: 1, locked: false, visible: true,
        content: "Hello", fontFamily: "Inter", size: 10, weight: 400,
        lineHeight: 1.2, letterSpacing: 1, align: "left", color: "#FFFFFF",
        shadow: { color: "#000000", blur: 12, offsetX: 4, offsetY: -6, opacity: 0.5 },
      },
      {
        id: "group", type: "group", x: 10, y: 40, width: 80, height: 40,
        rotation: 0, opacity: 1, locked: false, visible: true,
        children: [{
          id: "card", type: "shape", x: 0, y: 0, width: 80, height: 40,
          rotation: 0, opacity: 1, locked: false, visible: true,
          kind: "rect", fill: "#101827", radius: 6,
          stroke: { color: "#FFFFFF", width: 4 },
        }],
      },
      {
        id: "image", type: "image", x: 10, y: 10, width: 20, height: 20,
        rotation: 0, opacity: 1, locked: false, visible: true,
        assetUrl: "assets/image.png", fit: "contain", cornerRadius: 2, blur: 6,
      },
      {
        id: "frame", type: "device-frame", x: 40, y: 10, width: 20, height: 40,
        rotation: 0, opacity: 1, locked: false, visible: true,
        deviceType: "iphone", fit: "cover", blur: 5,
      },
    ];

    const resized = resizeScreenArtboard(source, "default", "hero", { width: 200, height: 200 });

    expect(resized.layouts[0]!.screens[0]!.elements).toMatchObject([
      {
        type: "text",
        shadow: { color: "#000000", blur: 24, offsetX: 8, offsetY: -12, opacity: 0.5 },
      },
      {
        type: "group",
        children: [{
          type: "shape",
          radius: 12,
          stroke: { color: "#FFFFFF", width: 8 },
        }],
      },
      { type: "image", cornerRadius: 4, blur: 12 },
      { type: "device-frame", blur: 10 },
    ]);
  });

  it("rejects artboard fits that exceed bounded visual metrics", () => {
    const source = sampleProject();
    source.layouts[0]!.screens[0]!.artboard = { width: 100, height: 100 };
    source.layouts[0]!.screens[0]!.elements = [{
      id: "headline", type: "text", x: 10, y: 10, width: 80, height: 20,
      rotation: 0, opacity: 1, locked: false, visible: true,
      content: "Hello", fontFamily: "Inter", size: 10, weight: 400,
      lineHeight: 1.2, letterSpacing: 1, align: "left", color: "#FFFFFF",
      shadow: { color: "#000000", blur: 60, offsetX: 0, offsetY: 4, opacity: 0.5 },
    }];
    const original = structuredClone(source);

    expect(() => resizeScreenArtboard(source, "default", "hero", { width: 200, height: 200 }))
      .toThrow('Cannot scale text shadow blur above 100 for element "headline"');
    expect(source).toEqual(original);
  });

  it("resizes one store target output set without changing roots or sibling targets", () => {
    let withTargets = sampleProject();
    for (const rootId of ["hero", "details"]) {
      withTargets = ensureStoreTargetVariant(withTargets, "default", rootId, {
        id: "6.5", width: 1284, height: 2778,
      }).project;
      withTargets = ensureStoreTargetVariant(withTargets, "default", rootId, {
        id: "5.5", width: 1242, height: 2688,
      }).project;
    }
    const source = withTargets.layouts[0]!.screens.find((screen) =>
      screen.variantOf === "hero" && screen.storeTargetId === "6.5"
    )!;
    const originalRoots = withTargets.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined);
    const originalSiblingTarget = withTargets.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "5.5");

    const resized = resizeStoreOutputArtboards(withTargets, "default", source.id, {
      width: 642,
      height: 1389,
    });

    const resizedTarget = resized.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "6.5");
    expect(resizedTarget).toHaveLength(2);
    expect(resizedTarget.every((screen) =>
      screen.artboard.width === 642 && screen.artboard.height === 1389
    )).toBe(true);
    expect(resized.layouts[0]!.screens.filter((screen) => screen.storeTargetId === undefined))
      .toEqual(originalRoots);
    expect(resized.layouts[0]!.screens.filter((screen) => screen.storeTargetId === "5.5"))
      .toEqual(originalSiblingTarget);
  });

  it("resizes every master screen in one store output set", () => {
    const source = sampleProject();
    source.layouts[0]!.screens.forEach((screen) => {
      screen.artboard = { width: 660, height: 1434 };
    });

    const resized = resizeStoreOutputArtboards(source, "default", "hero", { width: 1320, height: 2868 });

    expect(resized.layouts[0]!.screens.filter((screen) => screen.variantOf === undefined))
      .toHaveLength(2);
    expect(resized.layouts[0]!.screens.every((screen) =>
      screen.artboard.width === 1320 && screen.artboard.height === 2868
    )).toBe(true);
  });
});
