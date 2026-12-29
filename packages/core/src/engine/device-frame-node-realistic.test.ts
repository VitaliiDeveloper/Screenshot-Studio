// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { deviceFramePreset, type DeviceFrameElement, type DeviceFrameId } from "@screenshot-studio/core/model";
import { elementToNodeConfig } from "./node-config.js";
import type { ImageCache, NodeConfig } from "./node-types.js";

const shot = { width: 1206, height: 2622 } as unknown as HTMLImageElement;
const landscapeShot = { width: 2622, height: 1206 } as unknown as HTMLImageElement;
const images: ImageCache = new Map([["assets/shot.png", shot], ["assets/landscape.png", landscapeShot]]);

function frame(deviceType: DeviceFrameId, width = 600, assetUrl = "assets/shot.png"): DeviceFrameElement {
  return {
    id: "frame",
    type: "device-frame",
    x: 10,
    y: 20,
    width,
    height: width / deviceFramePreset(deviceType).recipe.spec.aspectRatio,
    rotation: 0,
    opacity: 1,
    locked: false,
    visible: true,
    deviceType,
    assetUrl,
    fit: "cover",
  };
}

function children(element: DeviceFrameElement): NodeConfig[] {
  const node = elementToNodeConfig(element, { images });
  if (node.konva !== "Group") throw new Error("expected a device-frame Group");
  return node.children;
}

describe("realistic device-frame rendering", () => {
  it("insets the shadowed body and rim from the box and paints buttons in the gap", () => {
    const element = frame("phone-island-dark");
    const { width: W, height: H } = element;
    const recipe = deviceFramePreset("phone-island-dark").recipe;
    const inset = recipe.bodyInset!;
    const nodes = children(element);
    const [body, rim, ...rest] = nodes;

    expect(body).toMatchObject({
      konva: "Rect",
      config: {
        x: inset.left * W,
        y: 0,
        width: W - (inset.left + inset.right) * W,
        height: H,
        fill: recipe.spec.bezelColor,
        cornerRadius: recipe.spec.frameCornerRadius * W,
        shadowEnabled: true,
      },
    });
    const rimWidth = recipe.outline!.widthFrac * W;
    expect(rim).toMatchObject({
      konva: "Rect",
      config: {
        x: inset.left * W + rimWidth / 2,
        y: rimWidth / 2,
        stroke: recipe.outline!.color,
        strokeWidth: rimWidth,
      },
    });

    const buttons = rest.slice(0, recipe.buttons!.length);
    expect(buttons).toHaveLength(4);
    for (const [index, button] of recipe.buttons!.entries()) {
      const node = buttons[index]!;
      expect(node.konva).toBe("Rect");
      const config = node.config as { x: number; y: number; width: number; height: number; fill: string };
      expect(config.fill).toBe(button.color);
      expect(config.y).toBeCloseTo(button.startFrac * H, 9);
      expect(config.height).toBeCloseTo(button.lengthFrac * H, 9);
      if (button.edge === "left") {
        expect(config.x).toBe(0);
        expect(config.width).toBeCloseTo(inset.left * W, 9);
      } else {
        expect(config.x + config.width).toBeCloseTo(W, 9);
        expect(config.width).toBeCloseTo(inset.right * W, 9);
      }
    }

    // Buttons are behind the screen slot, screenshot, and the floating cutout.
    const kinds = rest.slice(recipe.buttons!.length).map(({ konva }) => konva);
    expect(kinds).toEqual(["Rect", "Image", "Rect"]);
  });

  it("rounds only the outer side of a top-edge button and keeps every node inside the box", () => {
    const element = frame("tablet-slim-silver", 900);
    const { width: W, height: H } = element;
    const recipe = deviceFramePreset("tablet-slim-silver").recipe;
    const top = children(element).find((node) => node.konva === "Rect" && node.config.y === 0
      && node.config.height === recipe.bodyInset!.top * H);
    expect(top).toBeDefined();
    const radius = top!.config.cornerRadius as number[];
    expect(radius[0]).toBeGreaterThan(0);
    expect(radius.slice(2)).toEqual([0, 0]);

    for (const node of children(element)) {
      if (node.konva !== "Rect") continue;
      const { x = 0, y = 0, width = 0, height = 0 } = node.config;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(W + 1e-9);
      expect(y + height).toBeLessThanOrEqual(H + 1e-9);
    }
  });

  it("shows a native capture under cover with almost none of its source pixels cropped", () => {
    const image = children(frame("phone-island-silver")).find((node) => node.konva === "Image")!;
    const config = image.config as unknown as { cropWidth: number; cropHeight: number };
    expect(Math.abs(config.cropWidth - 1206)).toBeLessThan(4);
    expect(Math.abs(config.cropHeight - 2622)).toBeLessThan(4);
  });

  it("paints a landscape variant with top and bottom buttons, an upright cutout, and an uncropped capture", () => {
    const element = frame("phone-island-dark-landscape", 1200, "assets/landscape.png");
    const { width: W, height: H } = element;
    const recipe = deviceFramePreset("phone-island-dark-landscape").recipe;
    const nodes = children(element);
    const buttons = nodes.slice(2, 2 + recipe.buttons!.length);
    expect(buttons.map(({ config }) => (config.y as number) === 0 ? "top" : "bottom"))
      .toEqual(["bottom", "bottom", "bottom", "top"]);
    for (const { config } of buttons) {
      expect(config.height).toBeCloseTo(recipe.bodyInset!.top * H, 9);
      expect((config.x as number) + (config.width as number)).toBeLessThanOrEqual(W + 1e-9);
    }

    const cutout = nodes.at(-1)!;
    expect(cutout.konva).toBe("Rect");
    const { width, height, x } = cutout.config as { width: number; height: number; x: number };
    expect(height).toBeGreaterThan(width);
    expect(x).toBeGreaterThan(recipe.spec.slotInset.left * W);

    const image = nodes.find((node) => node.konva === "Image")!;
    const config = image.config as unknown as { cropWidth: number; cropHeight: number };
    expect(Math.abs(config.cropWidth - 2622)).toBeLessThan(4);
    expect(Math.abs(config.cropHeight - 1206)).toBeLessThan(4);
  });
});
