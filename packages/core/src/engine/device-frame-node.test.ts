// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  DEVICE_FRAME_IDS,
  deviceFramePreset,
  type DeviceFrameElement,
  type DeviceFrameId,
} from "@screenshot-studio/core/model";
import { deviceFrameToNodeConfig } from "./device-frame-node.js";
import type { ImageCache, NodeConfig } from "./node-types.js";

type RectConfig = { x: number; y: number; width: number; height: number; [key: string]: unknown };

// Only width/height are read by the fit math.
const wide = { width: 800, height: 400 } as unknown as HTMLImageElement;
const images: ImageCache = new Map([["assets/shot.png", wide]]);

function frame(deviceType: DeviceFrameId, overrides: Partial<DeviceFrameElement> = {}): DeviceFrameElement {
  return {
    id: "frame", type: "device-frame", x: 40, y: 60, width: 600, height: 1200, rotation: 12, opacity: 0.75,
    locked: false, visible: true, deviceType, assetUrl: "assets/shot.png", fit: "cover", ...overrides,
  };
}

function render(element: DeviceFrameElement, cache: ImageCache | undefined) {
  const node = deviceFrameToNodeConfig(element, {
    id: element.id, x: element.x, y: element.y, rotation: element.rotation, opacity: element.opacity,
  }, cache);
  if (node.konva !== "Group") throw new Error("expected Group");
  return node;
}

function slotOf(element: DeviceFrameElement) {
  const { spec } = deviceFramePreset(element.deviceType).recipe;
  const x = spec.slotInset.left * element.width;
  const y = spec.slotInset.top * element.height;
  const width = element.width - (spec.slotInset.left + spec.slotInset.right) * element.width;
  const height = element.height - (spec.slotInset.top + spec.slotInset.bottom) * element.height;
  return { x, y, width, height, radius: spec.slotCornerRadius * width };
}

function contentIndex(children: readonly NodeConfig[]): number {
  return children.findIndex((child) => child.konva === "Image"
    || (child.konva === "Rect" && (child.config as RectConfig).fill === "#374151"));
}

describe("deviceFrameToNodeConfig — group boundary", () => {
  it("carries the shared transform and box size on the group and nothing else", () => {
    const node = render(frame("iphone"), images);
    expect(node.config).toEqual({ id: "frame", x: 40, y: 60, rotation: 12, opacity: 0.75, width: 600, height: 1200 });
  });

  it.each(DEVICE_FRAME_IDS)("composes %s in box-local coordinates with finite geometry", (deviceType) => {
    const element = frame(deviceType);
    const node = render(element, images);
    for (const child of node.children) {
      for (const [key, value] of Object.entries(child.config)) {
        if (typeof value === "number") expect(Number.isFinite(value), `${deviceType} ${key}`).toBe(true);
      }
      if (child.konva === "Rect" || child.konva === "Image") {
        const box = child.config as RectConfig;
        expect(box.x, deviceType).toBeGreaterThanOrEqual(0);
        expect(box.y, deviceType).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, deviceType).toBeLessThanOrEqual(element.width + 1e-9);
        expect(box.y + box.height, deviceType).toBeLessThanOrEqual(element.height + 1e-9);
      }
    }
    // Body and slot always come before the content, so the bezel never covers the screenshot.
    const slot = slotOf(element);
    const content = contentIndex(node.children);
    expect(content, deviceType).toBeGreaterThan(0);
    expect(node.children[content - 1], deviceType).toEqual({
      konva: "Rect",
      config: { x: slot.x, y: slot.y, width: slot.width, height: slot.height, fill: "#000000", cornerRadius: slot.radius },
    });
  });
});

describe("deviceFrameToNodeConfig — content", () => {
  it("covers the slot with a centred crop of the screenshot and blurs only the content", () => {
    const element = frame("iphone", { blur: 6 });
    const node = render(element, images);
    const slot = slotOf(element);
    const image = node.children[contentIndex(node.children)]!;
    expect(image.konva).toBe("Image");
    // A 2:1 image covering a tall slot keeps full height and crops the sides symmetrically.
    const cropWidth = 400 * (slot.width / slot.height);
    expect(image.config).toMatchObject({
      x: slot.x, y: slot.y, width: slot.width, height: slot.height, image: wide, cornerRadius: slot.radius,
      cropY: 0, cropHeight: 400,
    });
    expect((image.config as { cropX: number }).cropX).toBeCloseTo((800 - cropWidth) / 2, 9);
    expect((image.config as { cropWidth: number }).cropWidth).toBeCloseTo(cropWidth, 9);
    expect(image).toMatchObject({ filter: { kind: "blur", radius: 6 } });
    for (const child of node.children) if (child !== image) expect(child).not.toHaveProperty("filter");
  });

  it("letterboxes a contained screenshot inside the slot without cropping it", () => {
    const element = frame("tablet", { fit: "contain" });
    const node = render(element, images);
    const slot = slotOf(element);
    const image = node.children[contentIndex(node.children)]!.config as RectConfig;
    const drawHeight = slot.width / 2;
    expect(image.x).toBeCloseTo(slot.x, 9);
    expect(image.width).toBeCloseTo(slot.width, 9);
    expect(image.height).toBeCloseTo(drawHeight, 9);
    expect(image.y).toBeCloseTo(slot.y + (slot.height - drawHeight) / 2, 9);
    expect(image.cropX).toBeUndefined();
    expect(image.cropWidth).toBeUndefined();
  });

  it("omits the blur filter for a zero blur", () => {
    const node = render(frame("iphone", { blur: 0 }), images);
    expect(node.children[contentIndex(node.children)]).toMatchObject({ konva: "Image", filter: undefined });
  });

  it.each([
    ["no asset", frame("iphone", { assetUrl: undefined }), images],
    ["an undecoded asset", frame("iphone", { assetUrl: "assets/missing.png" }), images],
    ["no image cache", frame("iphone"), undefined],
  ] as const)("draws a dashed drop target inside the slot for %s", (_label, element, cache) => {
    const node = render(element, cache);
    const slot = slotOf(element);
    const placeholder = node.children[contentIndex(node.children)]!;
    expect(placeholder.konva).toBe("Rect");
    expect(placeholder.config).toMatchObject({
      x: slot.x + slot.width * 0.08,
      y: slot.y + slot.height * 0.42,
      width: slot.width * 0.84,
      height: slot.height * 0.16,
      fill: "#374151",
      stroke: "#9CA3AF",
      dash: [Math.max(6, 600 * 0.015), Math.max(4, 600 * 0.01)],
    });
    expect(node.children.some((child) => child.konva === "Image")).toBe(false);
  });

  it("keeps the drop-target stroke and dash legible on a tiny frame", () => {
    const element = frame("iphone", { assetUrl: undefined, width: 40, height: 80 });
    const children = render(element, images).children;
    const placeholder = children[contentIndex(children)]!;
    expect(placeholder.config).toMatchObject({ strokeWidth: 2, dash: [6, 4] });
  });
});

describe("deviceFrameToNodeConfig — recipe parts", () => {
  it("scales the shadow blur and offsets on each axis by the box", () => {
    const element = frame("phone-modern-dark", { width: 500, height: 1000 });
    const shadow = deviceFramePreset("phone-modern-dark").recipe.shadow!;
    expect(render(element, images).children[0]!.config).toMatchObject({
      shadowColor: shadow.color,
      shadowOpacity: shadow.opacity,
      shadowBlur: shadow.blurFrac * 500,
      shadowOffsetX: shadow.offsetXFrac * 500,
      shadowOffsetY: shadow.offsetYFrac * 1000,
      shadowEnabled: true,
    });
  });

  it("backs a transparent frameless silhouette with an opaque shadow caster", () => {
    const recipe = deviceFramePreset("frameless-phone").recipe;
    expect(recipe.spec.bezelColor).toBe("#00000000");
    expect(recipe.shadow).toBeDefined();
    const [backing, body] = render(frame("frameless-phone"), images).children;
    expect(backing).toMatchObject({ konva: "Rect", config: { x: 0, y: 0, width: 600, height: 1200, fill: "#000000", shadowEnabled: true } });
    expect(body).toMatchObject({ konva: "Rect", config: { fill: "#00000000" } });
    expect(body!.config).not.toHaveProperty("shadowEnabled");
  });

  it("puts a laptop base centred on the bottom edge", () => {
    const element = frame("laptop-silver", { width: 1000, height: 640 });
    const base = deviceFramePreset("laptop-silver").recipe.base!;
    const baseNode = render(element, images).children.find((child) => (child.config as RectConfig).fill === base.color)!;
    const box = baseNode.config as RectConfig;
    expect(box.x + box.width / 2).toBeCloseTo(500, 9);
    expect(box.width).toBeCloseTo(base.widthFrac * 1000, 9);
    expect(box.y + box.height).toBeCloseTo(640 - base.bottomFrac * 640, 9);
  });

  it("draws a punch-hole camera as an ellipse and a pill camera as a rounded rect, both after content", () => {
    for (const deviceType of ["phone-punch-hole-dark", "phone-modern-dark"] as const) {
      const element = frame(deviceType);
      const camera = deviceFramePreset(deviceType).recipe.camera!;
      const children = render(element, images).children;
      const index = children.findIndex((child) => (child.config as { fill?: string }).fill === camera.color);
      const node = children[index]!;
      expect(index, deviceType).toBeGreaterThan(contentIndex(children));
      if (camera.kind === "circle") {
        expect(node).toEqual({
          konva: "Ellipse",
          config: {
            x: camera.xFrac * 600, y: camera.yFrac * 1200,
            radiusX: camera.widthFrac * 600 / 2, radiusY: camera.heightFrac * 1200 / 2, fill: camera.color,
          },
        });
      } else {
        const width = camera.widthFrac * 600;
        const height = camera.heightFrac * 1200;
        expect(node).toEqual({
          konva: "Rect",
          config: {
            x: camera.xFrac * 600 - width / 2, y: camera.yFrac * 1200 - height / 2, width, height,
            fill: camera.color, cornerRadius: Math.min(width, height) / 2,
          },
        });
      }
    }
  });

  it("draws browser chrome with evenly spaced window controls and an address bar over the content", () => {
    const element = frame("browser-light", { width: 1600, height: 1000 });
    const chrome = deviceFramePreset("browser-light").recipe.browserChrome!;
    const children = render(element, images).children;
    const content = contentIndex(children);
    // The light bezel may share the chrome color, so take the last match: the bar drawn over content.
    const bar = children.map((child) => (child.config as { fill?: string }).fill).lastIndexOf(chrome.backgroundColor);
    expect(bar).toBeGreaterThan(content);
    const radius = deviceFramePreset("browser-light").recipe.spec.frameCornerRadius * 1600;
    expect(children[bar]!.config).toMatchObject({ x: 0, y: 0, width: 1600, height: chrome.heightFrac * 1000, cornerRadius: [radius, radius, 0, 0] });

    const controls = children.filter((child) => child.konva === "Ellipse");
    expect(controls).toHaveLength(chrome.controls.count);
    const centres = controls.map((child) => (child.config as { x: number }).x);
    const step = chrome.controls.radiusFrac * 1600 * 2 + chrome.controls.gapFrac * 1600;
    centres.forEach((x, index) => expect(x).toBeCloseTo(chrome.controls.firstCenterXFrac * 1600 + index * step, 9));

    const address = children.find((child) => (child.config as { fill?: string }).fill === chrome.addressBar.color)!.config as RectConfig;
    expect(address.x).toBeCloseTo(chrome.addressBar.leftFrac * 1600, 9);
    expect(address.x + address.width).toBeCloseTo(1600 - chrome.addressBar.rightFrac * 1600, 9);
  });

  it("insets an outline by half its stroke and never gives it a negative corner radius", () => {
    const outline = deviceFramePreset("phone-outline").recipe.outline!;
    const children = render(frame("phone-outline"), images).children;
    const stroke = children.find((child) => (child.config as { stroke?: string }).stroke === outline.color)!.config as RectConfig;
    const inset = outline.insetFrac * 600 + outline.widthFrac * 600 / 2;
    expect(stroke).toMatchObject({ strokeWidth: outline.widthFrac * 600 });
    expect(stroke.x).toBeCloseTo(inset, 9);
    expect(stroke.width).toBeCloseTo(600 - inset * 2, 9);
    expect(stroke.height).toBeCloseTo(1200 - inset * 2, 9);
    expect(stroke.cornerRadius as number).toBeGreaterThanOrEqual(0);

    for (const deviceType of DEVICE_FRAME_IDS) {
      if (!deviceFramePreset(deviceType).recipe.outline) continue;
      for (const child of render(frame(deviceType, { width: 4, height: 4 }), images).children) {
        const radius = (child.config as { cornerRadius?: unknown }).cornerRadius;
        if (typeof radius === "number") expect(radius, deviceType).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("paints a notch in the bezel color after the content", () => {
    const spec = deviceFramePreset("iphone").recipe.spec;
    const children = render(frame("iphone"), images).children;
    const notch = children.at(-1)!;
    const width = spec.notch!.widthFrac * 600;
    const height = spec.notch!.heightFrac * 1200;
    expect(notch).toEqual({
      konva: "Rect",
      config: { x: (600 - width) / 2, y: spec.notch!.topFrac * 1200, width, height, fill: spec.bezelColor, cornerRadius: height / 2 },
    });
  });
});
