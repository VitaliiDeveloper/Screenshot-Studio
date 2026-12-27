// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findStoreTarget, parseStoreSpecs } from "@screenshot-studio/core/export";
import { landscapeGeometry, recipeFromPhysicalGeometry } from "./device-frame-geometry.js";
import { REALISTIC_DEVICE_GEOMETRY, type RealisticDeviceFrameId } from "./device-frame-realistic.js";
import { deviceFramePreset } from "./device-frames.js";

const storeSpecs = parseStoreSpecs(JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../../store-specs.json", import.meta.url)), "utf8"),
));

function storeTarget(platform: string, family: string, id: string): { width: number; height: number } {
  return findStoreTarget(storeSpecs, platform, family, id);
}

function slotAspect(id: RealisticDeviceFrameId): number {
  const { aspectRatio, slotInset } = deviceFramePreset(id).recipe.spec;
  return aspectRatio * (1 - slotInset.left - slotInset.right) / (1 - slotInset.top - slotInset.bottom);
}

const ids = Object.keys(REALISTIC_DEVICE_GEOMETRY) as RealisticDeviceFrameId[];
const portraitIds = ids.filter((id) => !id.endsWith("-landscape"));
const isLandscape = (id: RealisticDeviceFrameId) => id.endsWith("-landscape");

describe("realistic device-frame presets", () => {
  it("size each screen slot to the native capture proportions of its device class", () => {
    const iphone = storeTarget("apple", "iphone", "6.3");
    const ipad = storeTarget("apple", "ipad", "13");
    const androidTablet = storeTarget("android", "tablet-10", "tablet-10-portrait");
    const iphoneLandscape = storeTarget("apple", "iphone", "6.3-landscape");
    const ipadLandscape = storeTarget("apple", "ipad", "13-landscape");
    const androidTabletLandscape = storeTarget("android", "tablet-10", "tablet-10-landscape");
    const expected: Record<RealisticDeviceFrameId, number> = {
      "phone-island-dark": iphone.width / iphone.height,
      "phone-island-silver": iphone.width / iphone.height,
      // Current 20:9 Android flagship capture; Play's 9:16 listing size is an artboard, not a screen.
      "phone-pinhole-dark": 1080 / 2424,
      "phone-pinhole-silver": 1080 / 2424,
      "tablet-slim-dark": ipad.width / ipad.height,
      "tablet-slim-silver": ipad.width / ipad.height,
      "tablet-widescreen-dark": androidTablet.width / androidTablet.height,
      "phone-island-dark-landscape": iphoneLandscape.width / iphoneLandscape.height,
      "phone-island-silver-landscape": iphoneLandscape.width / iphoneLandscape.height,
      "phone-pinhole-dark-landscape": 2424 / 1080,
      "phone-pinhole-silver-landscape": 2424 / 1080,
      "tablet-slim-dark-landscape": ipadLandscape.width / ipadLandscape.height,
      "tablet-slim-silver-landscape": ipadLandscape.width / ipadLandscape.height,
      "tablet-widescreen-dark-landscape": androidTabletLandscape.width / androidTabletLandscape.height,
    };
    for (const id of ids) expect(Math.abs(slotAspect(id) / expected[id] - 1), id).toBeLessThan(0.002);
  });

  it("are additive, opaque, and use only the phone and tablet recipe vocabulary", () => {
    for (const id of ids) {
      const preset = deviceFramePreset(id);
      expect(preset.legacy, id).toBe(false);
      expect(preset.tags, id).toContain("realistic");
      expect(preset.recipe.spec.bezelColor, id).toMatch(/^#[\dA-F]{6}$/i);
      expect(preset.recipe.spec.notch, id).toBeUndefined();
      expect(preset.recipe.base, id).toBeUndefined();
      expect(preset.recipe.browserChrome, id).toBeUndefined();
    }
  });

  it("insets the body only on edges that carry buttons and keeps buttons on straight body edges", () => {
    for (const id of ids) {
      const { spec, bodyInset, buttons } = deviceFramePreset(id).recipe;
      expect(bodyInset, id).toBeDefined();
      expect(buttons?.length, id).toBeGreaterThan(0);
      const inset = bodyInset!;
      const edgesWithButtons = new Set(buttons!.map(({ edge }) => edge));
      for (const edge of ["top", "right", "bottom", "left"] as const) {
        if (edgesWithButtons.has(edge)) expect(inset[edge], `${id} ${edge}`).toBeGreaterThan(0);
        else expect(inset[edge], `${id} ${edge}`).toBe(0);
      }
      // The outer radius is a fraction of box width; convert it once per axis.
      const radiusX = spec.frameCornerRadius;
      const radiusY = spec.frameCornerRadius * spec.aspectRatio;
      for (const button of buttons!) {
        expect(button.lengthFrac, id).toBeGreaterThan(0);
        expect(button.color, id).toMatch(/^#[\dA-F]{6}$/i);
        if (button.edge === "left" || button.edge === "right") {
          expect(button.startFrac, id).toBeGreaterThanOrEqual(inset.top + radiusY);
          expect(button.startFrac + button.lengthFrac, id).toBeLessThanOrEqual(1 - inset.bottom - radiusY);
        } else {
          expect(button.startFrac, id).toBeGreaterThanOrEqual(inset.left + radiusX);
          expect(button.startFrac + button.lengthFrac, id).toBeLessThanOrEqual(1 - inset.right - radiusX);
        }
      }
    }
  });

  it("keeps the rim on the bezel, the screen inside the body, and the cutout over the screen", () => {
    for (const id of ids) {
      const { spec, bodyInset, outline, camera } = deviceFramePreset(id).recipe;
      const inset = bodyInset!;
      const rimY = outline!.widthFrac * spec.aspectRatio;
      expect(outline!.insetFrac, id).toBe(0);
      expect(inset.left + outline!.widthFrac, id).toBeLessThan(spec.slotInset.left);
      expect(inset.right + outline!.widthFrac, id).toBeLessThan(spec.slotInset.right);
      expect(inset.top + rimY, id).toBeLessThan(spec.slotInset.top);
      expect(inset.bottom + rimY, id).toBeLessThan(spec.slotInset.bottom);

      const slotWidthFrac = 1 - spec.slotInset.left - spec.slotInset.right;
      expect(spec.slotCornerRadius * slotWidthFrac, id).toBeLessThan(spec.frameCornerRadius);

      const cam = camera!;
      expect(cam.xFrac - cam.widthFrac / 2, id).toBeGreaterThan(inset.left);
      expect(cam.xFrac + cam.widthFrac / 2, id).toBeLessThan(1 - inset.right);
      expect(cam.yFrac - cam.heightFrac / 2, id).toBeGreaterThan(inset.top);
      expect(cam.yFrac + cam.heightFrac / 2, id).toBeLessThan(1 - inset.bottom);
      // Portrait devices carry the camera at the top; landscape variants carry it on the left.
      const [near, nearSlot] = isLandscape(id)
        ? [cam.xFrac - cam.widthFrac / 2, spec.slotInset.left]
        : [cam.yFrac - cam.heightFrac / 2, spec.slotInset.top];
      const far = isLandscape(id) ? cam.xFrac + cam.widthFrac / 2 : cam.yFrac + cam.heightFrac / 2;
      if (deviceFramePreset(id).group === "phone") {
        // Phone cutouts float on the display, inside its leading edge.
        expect(near, id).toBeGreaterThan(nearSlot);
        expect(cam.xFrac - cam.widthFrac / 2, id).toBeGreaterThan(spec.slotInset.left);
        expect(cam.yFrac - cam.heightFrac / 2, id).toBeGreaterThan(spec.slotInset.top);
      } else {
        // Tablet cameras sit in the leading bezel, clear of the display.
        expect(far, id).toBeLessThan(nearSlot);
      }
    }
  });

  it("normalizes physical millimetres exactly into box fractions", () => {
    const recipe = recipeFromPhysicalGeometry(REALISTIC_DEVICE_GEOMETRY["phone-island-dark"]);
    const boxWidth = 71.5 + 0.45 * 2;
    const boxHeight = 149.6;
    expect(recipe.spec.aspectRatio).toBeCloseTo(boxWidth / boxHeight, 12);
    expect(recipe.bodyInset).toEqual({ top: 0, right: 0.45 / boxWidth, bottom: 0, left: 0.45 / boxWidth });
    expect(recipe.spec.slotInset.left * boxWidth).toBeCloseTo(0.45 + (71.5 - 66.6) / 2, 10);
    expect(recipe.spec.slotInset.top * boxHeight).toBeCloseTo((149.6 - 144.8) / 2, 10);
    expect(recipe.spec.slotCornerRadius).toBeCloseTo(9.6 / 66.6, 12);
    expect(recipe.buttons![0]).toEqual({
      edge: "left", startFrac: 31 / boxHeight, lengthFrac: 7.5 / boxHeight, color: "#2C2D30",
    });
    expect(recipe.camera).toMatchObject({ kind: "pill", xFrac: 0.5 });
    expect(recipe.camera!.yFrac * boxHeight).toBeCloseTo(7.25, 10);

    const tablet = recipeFromPhysicalGeometry(REALISTIC_DEVICE_GEOMETRY["tablet-slim-dark"]);
    const tabletBoxWidth = 215.5 + 0.5;
    expect(tablet.bodyInset!.top).toBeCloseTo(0.5 / (281.6 + 0.5), 12);
    expect(tablet.bodyInset!.left).toBe(0);
    expect(tablet.buttons![0]).toMatchObject({ edge: "top", startFrac: 175 / tabletBoxWidth });
    // The body is not centered in its box when buttons protrude from one side only.
    expect(tablet.camera!.xFrac).toBeCloseTo(215.5 / 2 / tabletBoxWidth, 12);
  });

  it("turns each portrait device a rigid quarter turn into its landscape variant", () => {
    for (const portraitId of portraitIds) {
      const landscapeId = `${portraitId}-landscape` as RealisticDeviceFrameId;
      const portrait = REALISTIC_DEVICE_GEOMETRY[portraitId];
      const landscape = REALISTIC_DEVICE_GEOMETRY[landscapeId];
      expect(landscape, landscapeId).toEqual(landscapeGeometry(portrait));
      expect(landscape.body, landscapeId).toEqual({
        width: portrait.body.height, height: portrait.body.width, cornerRadius: portrait.body.cornerRadius,
      });
      expect(landscape.display, landscapeId).toEqual({
        width: portrait.display.height, height: portrait.display.width, cornerRadius: portrait.display.cornerRadius,
      });
      expect(landscape.camera, landscapeId).toMatchObject({
        width: portrait.camera.height,
        height: portrait.camera.width,
        centerX: portrait.camera.centerY,
        centerY: portrait.body.width / 2,
      });
      expect(landscape.buttons, landscapeId).toHaveLength(portrait.buttons.length);
      expect(Math.abs(slotAspect(landscapeId) * slotAspect(portraitId) - 1), landscapeId).toBeLessThan(1e-9);

      const portraitPreset = deviceFramePreset(portraitId);
      const landscapePreset = deviceFramePreset(landscapeId);
      expect(landscapePreset).toMatchObject({
        group: portraitPreset.group,
        finish: portraitPreset.finish,
        recommendedFor: portraitPreset.recommendedFor,
        legacy: false,
      });
      expect(landscapePreset.tags).toEqual([...portraitPreset.tags.slice(0, -1), "landscape", portraitPreset.tags.at(-1)]);
      expect(portraitPreset.tags).not.toContain("landscape");
    }
  });

  it("maps every button edge and keeps the physical shadow when turning a device", () => {
    const portrait = REALISTIC_DEVICE_GEOMETRY["tablet-slim-dark"];
    const landscape = landscapeGeometry({
      ...portrait,
      buttons: [
        { edge: "top", start: 175, length: 20 },
        { edge: "right", start: 22, length: 14 },
        { edge: "bottom", start: 30, length: 10 },
        { edge: "left", start: 60, length: 12 },
      ],
      camera: { ...portrait.camera, centerX: 50 },
    });
    expect(landscape.buttons).toEqual([
      { edge: "left", start: 215.5 - 175 - 20, length: 20 },
      { edge: "top", start: 22, length: 14 },
      { edge: "right", start: 215.5 - 30 - 10, length: 10 },
      { edge: "bottom", start: 60, length: 12 },
    ]);
    // A camera off the portrait centerline keeps its distance from the turned edge.
    expect(landscape.camera).toMatchObject({ centerX: portrait.camera.centerY, centerY: 215.5 - 50 });

    const island = REALISTIC_DEVICE_GEOMETRY["phone-island-dark"];
    const portraitRecipe = recipeFromPhysicalGeometry(island);
    const landscapeRecipe = recipeFromPhysicalGeometry(landscapeGeometry(island));
    const portraitBox = { width: 71.5 + 0.45 * 2, height: 149.6 };
    const landscapeBox = { width: 149.6, height: 71.5 + 0.45 * 2 };
    expect(landscapeRecipe.shadow!.blurFrac * landscapeBox.width)
      .toBeCloseTo(portraitRecipe.shadow!.blurFrac * portraitBox.width, 10);
    expect(landscapeRecipe.shadow!.offsetYFrac * landscapeBox.height)
      .toBeCloseTo(portraitRecipe.shadow!.offsetYFrac * portraitBox.height, 10);
    expect(landscapeRecipe.shadow!.offsetXFrac).toBe(0);
    expect(landscapeRecipe.bodyInset).toEqual({ top: 0.45 / landscapeBox.height, right: 0, bottom: 0.45 / landscapeBox.height, left: 0 });
    // The pill cutout stands upright beside the display's left edge, vertically centered.
    expect(landscapeRecipe.camera).toMatchObject({ kind: "pill", yFrac: 0.5 });
    expect(landscapeRecipe.camera!.xFrac * landscapeBox.width).toBeCloseTo(7.25, 10);
    expect(landscapeRecipe.camera!.heightFrac * landscapeBox.height).toBeCloseTo(20.7, 10);
    expect(landscapeRecipe.camera!.widthFrac * landscapeBox.width).toBeCloseTo(6.1, 10);
  });
});
