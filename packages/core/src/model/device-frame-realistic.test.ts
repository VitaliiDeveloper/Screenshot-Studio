// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findStoreTarget, parseStoreSpecs } from "@screenshot-studio/core/export";
import { recipeFromPhysicalGeometry } from "./device-frame-geometry.js";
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

describe("realistic device-frame presets", () => {
  it("size each screen slot to the native capture proportions of its device class", () => {
    const iphone = storeTarget("apple", "iphone", "6.3");
    const ipad = storeTarget("apple", "ipad", "13");
    const androidTablet = storeTarget("android", "tablet-10", "tablet-10-portrait");
    const expected: Record<RealisticDeviceFrameId, number> = {
      "phone-island-dark": iphone.width / iphone.height,
      "phone-island-silver": iphone.width / iphone.height,
      // Current 20:9 Android flagship capture; Play's 9:16 listing size is an artboard, not a screen.
      "phone-pinhole-dark": 1080 / 2424,
      "phone-pinhole-silver": 1080 / 2424,
      "tablet-slim-dark": ipad.width / ipad.height,
      "tablet-slim-silver": ipad.width / ipad.height,
      "tablet-widescreen-dark": androidTablet.width / androidTablet.height,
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
      if (deviceFramePreset(id).group === "phone") {
        // Phone cutouts float on the display, below its top edge.
        expect(cam.yFrac - cam.heightFrac / 2, id).toBeGreaterThan(spec.slotInset.top);
        expect(cam.xFrac - cam.widthFrac / 2, id).toBeGreaterThan(spec.slotInset.left);
      } else {
        // Tablet cameras sit in the top bezel, clear of the display.
        expect(cam.yFrac + cam.heightFrac / 2, id).toBeLessThan(spec.slotInset.top);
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
});
