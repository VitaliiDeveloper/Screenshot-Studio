// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import { backgroundToNodeConfig, elementToNodeConfig } from "./node-config.js";
import {
  ICON_PATHS,
  type GroupElement,
  type IconElement,
  type ShapeElement,
  type TextElement,
} from "@screenshot-studio/core/model";

const baseText: TextElement = {
  id: "t1", type: "text", x: 10, y: 20, width: 300, height: 100,
  rotation: 5, opacity: 0.8, locked: false, visible: true,
  content: "Hi", fontFamily: "Pacifico", size: 96, weight: 600,
  lineHeight: 1.2, letterSpacing: 2, align: "center", color: "#FFFFFF",
};

const baseShape: ShapeElement = {
  id: "s1", type: "shape", x: 0, y: 0, width: 50, height: 40,
  rotation: 0, opacity: 1, locked: false, visible: true,
  kind: "rect", fill: "#FF0000", radius: 8,
};

describe("backgroundToNodeConfig", () => {
  it("maps solid and translated gradients with local deterministic points", () => {
    expect(backgroundToNodeConfig(
      { type: "solid", color: "#112233" },
      { x: 300, y: 40, width: 200, height: 100 },
    )).toMatchObject({
      konva: "Rect", config: { x: 300, y: 40, width: 200, height: 100, fill: "#112233" },
    });

    const gradient = backgroundToNodeConfig(
      { type: "linear-gradient", from: "#000000", to: "#FFFFFF", angle: 0 },
      { x: 300, y: 40, width: 200, height: 100 },
    );
    expect(gradient).toMatchObject({
      konva: "Rect",
      config: {
        x: 300, y: 40, width: 200, height: 100,
        fillLinearGradientStartPoint: { x: 0, y: 50 },
        fillLinearGradientEndPoint: { x: 200, y: 50 },
        fillLinearGradientColorStops: [0, "#000000", 1, "#FFFFFF"],
      },
    });
  });

  it("maps image contain/cover and preserves an alpha-bearing fallback before preload", () => {
    const image = { width: 400, height: 400 } as unknown as HTMLImageElement;
    const background = {
      type: "image" as const, assetUrl: "background.png", fit: "contain" as const, color: "#12345680",
    };
    const missing = backgroundToNodeConfig(background, { x: 20, y: 30, width: 200, height: 100 });
    expect(missing).toMatchObject({
      konva: "Rect", config: { x: 20, y: 30, width: 200, height: 100, fill: "#12345680" },
    });

    const contain = backgroundToNodeConfig(
      background,
      { x: 20, y: 30, width: 200, height: 100 },
      new Map([["background.png", image]]),
    );
    if (contain.konva !== "Group") throw new Error("expected Group");
    expect(contain.config).toMatchObject({ x: 20, y: 30, width: 200, height: 100 });
    expect(contain.children[0]).toMatchObject({
      konva: "Rect", config: { x: 0, y: 0, width: 200, height: 100, fill: "#12345680" },
    });
    expect(contain.children[1]).toMatchObject({
      konva: "Image", config: { x: 50, y: 0, width: 100, height: 100, image },
    });

    const cover = backgroundToNodeConfig(
      { ...background, fit: "cover" },
      { width: 200, height: 100 },
      new Map([["background.png", image]]),
    );
    if (cover.konva !== "Group") throw new Error("expected Group");
    expect(cover.children[1]).toMatchObject({
      konva: "Image",
      config: { width: 200, height: 100, cropX: 0, cropY: 100, cropWidth: 400, cropHeight: 200 },
    });
  });
});

describe("elementToNodeConfig", () => {
  it("maps a text element to a Konva Text config", () => {
    const result = elementToNodeConfig(baseText);
    expect(result.konva).toBe("Text");
    expect(result.config).toMatchObject({
      id: "t1", x: 10, y: 20, width: 300, height: 100,
      rotation: 5, opacity: 0.8, text: "Hi", fontFamily: "Pacifico",
      fontSize: 96, fontStyle: "600", lineHeight: 1.2,
      letterSpacing: 2, align: "center", verticalAlign: "top", direction: "ltr", fill: "#FFFFFF",
    });
  });

  it("maps persisted vertical text alignment through the shared renderer", () => {
    const result = elementToNodeConfig({ ...baseText, verticalAlign: "bottom" });

    expect(result.konva).toBe("Text");
    expect(result.config).toMatchObject({ verticalAlign: "bottom" });
  });

  it("maps explicit rtl direction without changing physical alignment", () => {
    const result = elementToNodeConfig({ ...baseText, align: "right" }, { direction: "rtl" });

    expect(result.konva).toBe("Text");
    expect(result.config).toMatchObject({ direction: "rtl", align: "right" });
  });

  it("maps strict text shadow literals to Konva props", () => {
    const result = elementToNodeConfig({
      ...baseText,
      shadow: { color: "#000000", blur: 12, offsetX: 3, offsetY: 6, opacity: 0.4 },
    });
    expect(result.config).toMatchObject({
      shadowColor: "#000000", shadowBlur: 12, shadowOffsetX: 3, shadowOffsetY: 6,
      shadowOpacity: 0.4, shadowEnabled: true,
    });
  });

  it("maps a shape element to a Konva Rect config", () => {
    const result = elementToNodeConfig(baseShape);
    expect(result.konva).toBe("Rect");
    expect(result.config).toMatchObject({
      id: "s1", x: 0, y: 0, width: 50, height: 40,
      rotation: 0, opacity: 1, fill: "#FF0000", cornerRadius: 8,
    });
  });

  it("maps ellipse, gradient, and stroke through one logical group", () => {
    const result = elementToNodeConfig({
      ...baseShape,
      kind: "ellipse",
      gradient: { from: "#000000", to: "#FFFFFF", angle: 0 },
      stroke: { color: "#FF00FF", width: 3 },
    });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.config).toMatchObject({ id: "s1", x: 0, y: 0, width: 50, height: 40 });
    expect(result.children[0]).toMatchObject({
      konva: "Ellipse",
      config: {
        x: 25, y: 20, radiusX: 25, radiusY: 20,
        stroke: "#FF00FF", strokeWidth: 3,
        fillLinearGradientStartPoint: { x: 0, y: 20 },
        fillLinearGradientEndPoint: { x: 50, y: 20 },
        fillLinearGradientColorStops: [0, "#000000", 1, "#FFFFFF"],
      },
    });
  });
});

describe("elementToNodeConfig — trusted vector icon", () => {
  const icon: IconElement = {
    id: "icon", type: "icon", x: 20, y: 30, width: 120, height: 240,
    rotation: 10, opacity: 0.75, locked: false, visible: true,
    icon: "heart", color: "#FF3366", strokeWidth: 4,
  };

  it("maps the strict id to a logical box plus a deterministic core Path", () => {
    const result = elementToNodeConfig(icon);
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.config).toMatchObject({ id: "icon", x: 20, y: 30, width: 120, height: 240 });
    expect(result.children[0]).toMatchObject({
      konva: "Rect", config: { x: 0, y: 0, width: 120, height: 240, fill: "rgba(0,0,0,0)" },
    });
    expect(result.children[1]).toMatchObject({
      konva: "Path",
      config: {
        data: ICON_PATHS.heart, scaleX: 5, scaleY: 10,
        stroke: "#FF3366", strokeWidth: 4, strokeScaleEnabled: false,
        lineCap: "round", lineJoin: "round",
      },
    });
  });

  it("scales only the stroke width by the editor zoom, including grouped icons", () => {
    const group: GroupElement = {
      id: "group", type: "group", x: 0, y: 0, width: 120, height: 240,
      rotation: 0, opacity: 1, locked: false, visible: true, children: [icon],
    };
    const result = elementToNodeConfig(group, { zoom: 0.25 });
    if (result.konva !== "Group" || result.children[0]!.konva !== "Group") throw new Error("expected Groups");
    expect(result.children[0]!.children[1]!.config).toMatchObject({
      data: ICON_PATHS.heart, scaleX: 5, scaleY: 10, strokeWidth: 1, strokeScaleEnabled: false,
    });
  });
});

describe("elementToNodeConfig — persisted group", () => {
  const group: GroupElement = {
    id: "group", type: "group", x: 120, y: 80, width: 300, height: 180,
    rotation: 15, opacity: 0.75, locked: false, visible: true,
    children: [
      { ...baseShape, id: "visible", x: 10, y: 20, opacity: 0.5 },
      { ...baseText, id: "hidden", x: 100, y: 80, visible: false },
    ],
  };

  it("maps parent transforms and visible children in local z-order", () => {
    const result = elementToNodeConfig(group);
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.config).toMatchObject({
      id: "group", x: 120, y: 80, width: 300, height: 180, rotation: 15, opacity: 0.75,
    });
    expect(result.children).toHaveLength(1);
    expect(result.children[0]).toMatchObject({
      konva: "Rect",
      config: { id: "visible", x: 10, y: 20, opacity: 0.5, fill: "#FF0000" },
    });
  });
});
