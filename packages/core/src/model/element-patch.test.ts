// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { applyElementPatch, applyMatchingElementPatch } from "./element-patch.js";
import {
  Element as ElementSchema,
  type DeviceFrameElement,
  type GroupElement,
  type IconElement,
  type ImageElement,
  type ScreenshotElement,
  type ShapeElement,
  type TextElement,
} from "./schema.js";

const common = { rotation: 0, opacity: 1, locked: false, visible: true } as const;

function text(): TextElement {
  return {
    id: "copy", type: "text", x: 10, y: 20, width: 300, height: 80, ...common, role: "heading",
    content: "Hello", fontFamily: "Inter", size: 40, weight: 700, lineHeight: 1.2, letterSpacing: 0,
    align: "left", color: "#FFFFFF", shadow: { color: "#000000", blur: 4, offsetX: 1, offsetY: 2, opacity: 0.5 },
  };
}

function shape(): ShapeElement {
  return {
    id: "card", type: "shape", x: 0, y: 0, width: 100, height: 50, ...common, role: "surface",
    kind: "rect", fill: "#112233", radius: 8,
    gradient: { from: "#000000", to: "#FFFFFF", angle: 90 },
    stroke: { color: "#FFFFFF", width: 2 },
  };
}

function screenshot(): ScreenshotElement {
  return {
    id: "shot", type: "screenshot", x: 0, y: 0, width: 400, height: 800, ...common,
    assetUrl: "assets/shot.png", fit: "native", nativeInsets: { top: 10, right: 0, bottom: 20, left: 0 },
    cornerRadius: 0, blur: 3, crop: { x: 0.5, y: 0.5, zoom: 1 },
  };
}

function image(): ImageElement {
  return {
    id: "art", type: "image", x: 0, y: 0, width: 200, height: 200, ...common,
    assetUrl: "assets/art.png", fit: "contain", cornerRadius: 4, blur: 2, crop: { x: 0.5, y: 0.5, zoom: 2 },
  };
}

function icon(): IconElement {
  return {
    id: "star", type: "icon", x: 0, y: 0, width: 48, height: 48, ...common,
    icon: "star", color: "#FFD700", strokeWidth: 2,
  };
}

function frame(): DeviceFrameElement {
  return {
    id: "mockup", type: "device-frame", x: 0, y: 0, width: 400, height: 860, ...common,
    deviceType: "iphone", assetUrl: "assets/shot.png", fit: "cover", blur: 5,
  };
}

function group(): GroupElement {
  return {
    id: "group", type: "group", x: 100, y: 200, width: 200, height: 100, ...common,
    children: [
      { ...shape(), id: "group-card", x: 0, y: 0, width: 200, height: 50 },
      { ...text(), id: "group-copy", x: 20, y: 50, width: 160, height: 50, size: 20, letterSpacing: 1 },
    ],
  };
}

describe("applyElementPatch — shared fields", () => {
  it("writes every provided transform and metadata field and ignores undefined keys", () => {
    const element = shape();
    applyElementPatch(element, {
      x: 5, y: 6, width: 70, height: 30, rotation: 45, opacity: 0.4, locked: true, visible: false, name: "Card",
      fill: undefined,
    });
    expect(element).toMatchObject({
      x: 5, y: 6, width: 70, height: 30, rotation: 45, opacity: 0.4, locked: true, visible: false, name: "Card",
      fill: "#112233",
    });
  });

  it("leaves the element untouched for an empty patch", () => {
    const element = text();
    applyElementPatch(element, {});
    expect(element).toEqual(text());
  });
});

describe("applyElementPatch — optional fields", () => {
  it("sets a role and deletes it on null for text and shapes", () => {
    const heading = text();
    applyElementPatch(heading, { role: "body" });
    expect(heading.role).toBe("body");
    applyElementPatch(heading, { role: null });
    expect(heading).not.toHaveProperty("role");

    const card = shape();
    applyElementPatch(card, { role: null });
    expect(card).not.toHaveProperty("role");
  });

  it("carries colour fragments over a content change and keeps them for other fields", () => {
    const highlighted = (): TextElement => ({
      ...text(), content: "Track your sleep", fragments: [{ start: 11, end: 16, color: "#FFD60A" }],
    });
    const moved = highlighted();
    applyElementPatch(moved, { content: "Track your deep sleep" });
    expect(moved.fragments).toEqual([{ start: 16, end: 21, color: "#FFD60A" }]);

    const rewritten = highlighted();
    applyElementPatch(rewritten, { content: "Sleep better" });
    expect(rewritten).toMatchObject({ content: "Sleep better" });
    expect(rewritten).not.toHaveProperty("fragments");
    expect(ElementSchema.safeParse(rewritten).success).toBe(true);

    const same = highlighted();
    applyElementPatch(same, { content: "Track your sleep", color: "#000000" });
    expect(same.fragments).toEqual([{ start: 11, end: 16, color: "#FFD60A" }]);
    const styled = highlighted();
    applyElementPatch(styled, { size: 48 });
    expect(styled.fragments).toEqual([{ start: 11, end: 16, color: "#FFD60A" }]);
  });

  it("patches text styling and removes the shadow on null", () => {
    const element = text();
    applyElementPatch(element, {
      content: "مرحبا", fontFamily: "Noto Sans Arabic", size: 32, weight: 400, lineHeight: 1.4,
      letterSpacing: 1, align: "right", verticalAlign: "bottom", color: "#000000",
    });
    expect(element).toMatchObject({
      content: "مرحبا", fontFamily: "Noto Sans Arabic", size: 32, weight: 400, lineHeight: 1.4,
      letterSpacing: 1, align: "right", verticalAlign: "bottom", color: "#000000",
    });
    expect(element.shadow).toBeDefined();

    applyElementPatch(element, { shadow: null });
    expect(element).not.toHaveProperty("shadow");
    expect(ElementSchema.safeParse(element).success).toBe(true);
  });

  it("replaces and clears shape gradient and stroke independently", () => {
    const element = shape();
    applyElementPatch(element, { kind: "ellipse", radius: 0, gradient: null });
    expect(element.kind).toBe("ellipse");
    expect(element).not.toHaveProperty("gradient");
    expect(element.stroke).toEqual({ color: "#FFFFFF", width: 2 });

    applyElementPatch(element, { stroke: null, gradient: { from: "#FF0000", to: "#00FF00", angle: 0 } });
    expect(element).not.toHaveProperty("stroke");
    expect(element.gradient).toEqual({ from: "#FF0000", to: "#00FF00", angle: 0 });
  });

  it("clears image crop and blur on null and keeps them when omitted", () => {
    const element = image();
    applyElementPatch(element, { fit: "cover", cornerRadius: 12 });
    expect(element).toMatchObject({ fit: "cover", cornerRadius: 12, blur: 2, crop: { zoom: 2 } });
    applyElementPatch(element, { crop: null, blur: null });
    expect(element).not.toHaveProperty("crop");
    expect(element).not.toHaveProperty("blur");
  });

  it("patches icon glyph, color, and stroke width", () => {
    const element = icon();
    applyElementPatch(element, { icon: "heart", color: "#FF0000", strokeWidth: 3 });
    expect(element).toMatchObject({ icon: "heart", color: "#FF0000", strokeWidth: 3 });
  });

  it("detaches a device-frame screenshot and clears its blur on null", () => {
    const element = frame();
    applyElementPatch(element, { deviceType: "phone-modern-dark", fit: "contain" });
    expect(element).toMatchObject({ deviceType: "phone-modern-dark", fit: "contain", assetUrl: "assets/shot.png" });
    applyElementPatch(element, { assetUrl: null, blur: null });
    expect(element).not.toHaveProperty("assetUrl");
    expect(element).not.toHaveProperty("blur");
    expect(ElementSchema.safeParse(element).success).toBe(true);
  });
});

describe("applyElementPatch — native screenshot insets", () => {
  it("keeps insets while the screenshot stays 1:1", () => {
    const element = screenshot();
    applyElementPatch(element, { nativeInsets: { top: 0, right: 0, bottom: 40, left: 0 } });
    expect(element.nativeInsets).toEqual({ top: 0, right: 0, bottom: 40, left: 0 });
  });

  it("drops insets when the fit leaves native, as the schema requires", () => {
    const element = screenshot();
    applyElementPatch(element, { fit: "cover" });
    expect(element.fit).toBe("cover");
    expect(element).not.toHaveProperty("nativeInsets");
    expect(ElementSchema.safeParse(element).success).toBe(true);
  });

  it("refuses to attach insets to a non-native screenshot", () => {
    const element = { ...screenshot(), fit: "contain" as const };
    delete element.nativeInsets;
    applyElementPatch(element, { nativeInsets: { top: 5, right: 0, bottom: 0, left: 0 } });
    expect(element).not.toHaveProperty("nativeInsets");
  });

  it("clears crop, blur, and insets on null without touching the asset", () => {
    const element = screenshot();
    applyElementPatch(element, { crop: null, blur: null, nativeInsets: null, assetUrl: "assets/next.png" });
    expect(element).not.toHaveProperty("crop");
    expect(element).not.toHaveProperty("blur");
    expect(element).not.toHaveProperty("nativeInsets");
    expect(element.assetUrl).toBe("assets/next.png");
  });
});

describe("applyElementPatch — groups", () => {
  it("resizes a group from its width alone, scaling children and their visual metrics uniformly", () => {
    const element = group();
    applyElementPatch(element, { width: 400 });
    expect(element).toMatchObject({ x: 100, y: 200, width: 400, height: 200 });
    expect(element.children[0]).toMatchObject({ x: 0, y: 0, width: 400, height: 100, radius: 16, stroke: { width: 4 } });
    expect(element.children[1]).toMatchObject({ x: 40, y: 100, width: 320, height: 100, size: 40, letterSpacing: 2 });
    expect(element.children[1]).toMatchObject({ shadow: { blur: 8, offsetX: 2, offsetY: 4 } });
    expect(ElementSchema.safeParse(element).success).toBe(true);
  });

  it("resizes a group from its height alone", () => {
    const element = group();
    applyElementPatch(element, { height: 50 });
    expect(element).toMatchObject({ width: 100, height: 50 });
    expect(element.children[1]).toMatchObject({ x: 10, y: 25, size: 10 });
  });

  it("moves a group without rescaling its children", () => {
    const element = group();
    const children = structuredClone(element.children);
    applyElementPatch(element, { x: 0, y: 0, rotation: 15 });
    expect(element).toMatchObject({ x: 0, y: 0, rotation: 15, width: 200, height: 100 });
    expect(element.children).toEqual(children);
  });

  it("rejects a non-uniform group resize and leaves the group unchanged", () => {
    const element = group();
    expect(() => applyElementPatch(element, { width: 400, height: 400 })).toThrow(/uniformly/);
    expect(element).toEqual(group());
  });

  it("rejects a group resize whose children would leave the strict schema", () => {
    const element = group();
    // Stroke width 2 → 102 exceeds the schema maximum of 100.
    expect(() => applyElementPatch(element, { width: 200 * 51 })).toThrow(/shape stroke width/);
    expect(element).toEqual(group());
  });
});

describe("applyMatchingElementPatch", () => {
  it("applies the patch when the discriminant matches the live element", () => {
    const element = text();
    expect(applyMatchingElementPatch(element, { type: "text", patch: { content: "Updated" } })).toBe(true);
    expect((element as TextElement).content).toBe("Updated");
  });

  it("refuses a stale discriminant without mutating the element", () => {
    const element = shape();
    expect(applyMatchingElementPatch(element, { type: "text", patch: { content: "Wrong", x: 999 } })).toBe(false);
    expect(element).toEqual(shape());
  });
});
