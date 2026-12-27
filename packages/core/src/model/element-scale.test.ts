// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { scaleLeafElement } from "./element-scale.js";
import {
  LeafElement as LeafElementSchema,
  MEDIA_BLUR_MAX,
  SHAPE_STROKE_WIDTH_MAX,
  TEXT_SHADOW_BLUR_MAX,
  type DeviceFrameElement,
  type IconElement,
  type ImageElement,
  type ScreenshotElement,
  type ShapeElement,
  type TextElement,
} from "./schema.js";

const common = { rotation: 30, opacity: 0.5, locked: true, visible: false, name: "Layer" } as const;

const text: TextElement = {
  id: "copy", type: "text", x: 10, y: 20, width: 100, height: 40, ...common, role: "heading",
  content: "Hi", fontFamily: "Inter", size: 20, weight: 700, lineHeight: 1.3, letterSpacing: 1.5,
  align: "right", color: "#FFFFFF", shadow: { color: "#000000", blur: 4, offsetX: -2, offsetY: 3, opacity: 0.6 },
};

const shape: ShapeElement = {
  id: "card", type: "shape", x: 0, y: 5, width: 50, height: 30, ...common,
  kind: "rect", fill: "#112233", radius: 6, stroke: { color: "#FFFFFF", width: 2 },
  gradient: { from: "#000000", to: "#FFFFFF", angle: 45 },
};

const image: ImageElement = {
  id: "art", type: "image", x: 4, y: 8, width: 40, height: 20, ...common,
  assetUrl: "assets/art.png", fit: "cover", cornerRadius: 3, blur: 5, crop: { x: 0.2, y: 0.8, zoom: 2 },
};

const icon: IconElement = {
  id: "star", type: "icon", x: 2, y: 2, width: 24, height: 24, ...common,
  icon: "star", color: "#FFD700", strokeWidth: 1.5,
};

const frame: DeviceFrameElement = {
  id: "mockup", type: "device-frame", x: 10, y: 10, width: 200, height: 430, ...common,
  deviceType: "phone-modern-dark", assetUrl: "assets/shot.png", fit: "contain", blur: 4,
};

const native: ScreenshotElement = {
  id: "shot", type: "screenshot", x: 100, y: 50, width: 101, height: 201, ...common,
  assetUrl: "assets/shot.png", fit: "native", cornerRadius: 12, blur: 6,
  nativeInsets: { top: 3, right: 0, bottom: 5, left: 0 },
};

describe("scaleLeafElement — geometry", () => {
  it("scales the box about the parent origin, then offsets it, keeping non-geometric fields", () => {
    expect(scaleLeafElement(icon, 2, 100, -50)).toEqual({
      ...icon, x: 104, y: -46, width: 48, height: 48, strokeWidth: 3,
    });
  });

  it("uses the magnitude of a negative scale", () => {
    expect(scaleLeafElement(shape, -2)).toEqual(scaleLeafElement(shape, 2));
  });

  it("returns a new object and leaves the source leaf untouched", () => {
    const source = structuredClone(text);
    const scaled = scaleLeafElement(source, 3);
    expect(scaled).not.toBe(source);
    expect(source).toEqual(text);
  });

  it("is the identity for a unit scale", () => {
    for (const leaf of [text, shape, image, icon, frame, native]) {
      expect(scaleLeafElement(leaf, 1)).toEqual(leaf);
    }
  });
});

describe("scaleLeafElement — visual metrics", () => {
  it("scales text size, letter spacing, and every shadow pixel metric, not line height or opacity", () => {
    expect(scaleLeafElement(text, 0.5)).toEqual({
      ...text, x: 5, y: 10, width: 50, height: 20, size: 10, letterSpacing: 0.75,
      shadow: { color: "#000000", blur: 2, offsetX: -1, offsetY: 1.5, opacity: 0.6 },
    });
  });

  it("scales shape radius and stroke width but not the gradient angle", () => {
    expect(scaleLeafElement(shape, 3)).toEqual({
      ...shape, x: 0, y: 15, width: 150, height: 90, radius: 18, stroke: { color: "#FFFFFF", width: 6 },
    });
  });

  it("scales image corner radius and blur and keeps its normalized crop", () => {
    expect(scaleLeafElement(image, 2)).toEqual({
      ...image, x: 8, y: 16, width: 80, height: 40, cornerRadius: 6, blur: 10,
    });
  });

  it("scales a resampled screenshot like an image", () => {
    const cover: ScreenshotElement = { ...native, fit: "cover", nativeInsets: undefined };
    delete cover.nativeInsets;
    expect(scaleLeafElement(cover, 2)).toEqual({
      ...cover, x: 200, y: 100, width: 202, height: 402, cornerRadius: 24, blur: 12,
    });
  });

  it("scales device-frame content blur with the box", () => {
    expect(scaleLeafElement(frame, 0.5)).toEqual({
      ...frame, x: 5, y: 5, width: 100, height: 215, blur: 2,
    });
  });

  it("does not invent optional metrics the leaf lacks", () => {
    const plain: ImageElement = { ...image };
    delete plain.blur;
    expect(scaleLeafElement(plain, 2)).not.toHaveProperty("blur");
    const bare: TextElement = { ...text };
    delete bare.shadow;
    expect(scaleLeafElement(bare, 2)).not.toHaveProperty("shadow");
  });
});

describe("scaleLeafElement — native screenshots", () => {
  it("keeps the 1:1 pixel size and moves the rounded centre with the scale", () => {
    const scaled = scaleLeafElement(native, 2, 7, -3);
    // Centre (150.5, 150.5) → (301 + 7, 301 − 3); top-left = centre − half size, rounded.
    expect(scaled).toEqual({ ...native, x: Math.round(308 - 50.5), y: Math.round(298 - 100.5) });
    expect(scaled).toMatchObject({ width: 101, height: 201, cornerRadius: 12, blur: 6 });
    expect(Number.isInteger(scaled.x) && Number.isInteger(scaled.y)).toBe(true);
  });

  it("keeps a 1:1 shot's blur even when the scale would push it past the media maximum", () => {
    expect(scaleLeafElement(native, 100).blur).toBe(6);
  });
});

describe("scaleLeafElement — strict schema bounds", () => {
  it("accepts a metric that lands exactly on its maximum", () => {
    expect(scaleLeafElement({ ...image, blur: MEDIA_BLUR_MAX / 2 }, 2).blur).toBe(MEDIA_BLUR_MAX);
  });

  it.each([
    ["text shadow blur", { ...text, shadow: { ...text.shadow!, blur: TEXT_SHADOW_BLUR_MAX } }],
    ["shape stroke width", { ...shape, stroke: { color: "#FFFFFF", width: SHAPE_STROKE_WIDTH_MAX } }],
    ["media blur", { ...image, blur: MEDIA_BLUR_MAX }],
    ["media blur", { ...native, fit: "contain" as const, nativeInsets: undefined, blur: MEDIA_BLUR_MAX }],
    ["device-frame content blur", { ...frame, blur: MEDIA_BLUR_MAX }],
  ] as const)("refuses to scale %s above its maximum and names the element", (label, leaf) => {
    const source = Object.fromEntries(Object.entries(leaf).filter(([, value]) => value !== undefined));
    expect(() => scaleLeafElement(source as typeof leaf, 1.01)).toThrow(
      new RegExp(`Cannot scale ${label} above \\d+ for element "${leaf.id}"`),
    );
  });

  it("refuses a zero scale because a collapsed box leaves the strict schema", () => {
    expect(() => scaleLeafElement(icon, 0)).toThrow(/Cannot scale element "star" within strict schema v1: width:/);
  });

  it("returns schema-valid leaves for every element type", () => {
    for (const leaf of [text, shape, image, icon, frame, native]) {
      expect(LeafElementSchema.safeParse(scaleLeafElement(leaf, 1.75, 3, 4)).success, leaf.type).toBe(true);
    }
  });
});
