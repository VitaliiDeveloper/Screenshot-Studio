// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import type { DeviceFrameElement } from "@screenshot-studio/core/model";
import { elementToNodeConfig } from "./node-config.js";
import { frame, frameCache, frameStub } from "./node-config-test-fixtures.js";

describe("elementToNodeConfig — device-frame", () => {
  it("maps to a Group carrying the element box, positioned by x/y", () => {
    const result = elementToNodeConfig(frame, { images: frameCache });
    expect(result.konva).toBe("Group");
    expect(result.config).toMatchObject({ id: "df1", x: 100, y: 50, width: 1000, height: 1000 });
  });

  it("maps every trusted preset, with notch only where specified", () => {
    for (const deviceType of ["iphone", "android-phone", "tablet", "desktop", "tv", "watch"] as const) {
      const result = elementToNodeConfig({ ...frame, deviceType }, { images: frameCache });
      if (result.konva !== "Group") throw new Error("expected Group");
      expect(result.children[0]).toMatchObject({ konva: "Rect" });
      expect(result.children[1]).toMatchObject({ konva: "Rect", config: { fill: "#000000" } });
      expect(result.children[2]).toMatchObject({ konva: "Image", config: { image: frameStub } });
      expect(result.children).toHaveLength(deviceType === "iphone" || deviceType === "android-phone" ? 4 : 3);
    }
  });

  it("preserves the complete node-config boundary for all eight legacy presets", () => {
    const legacy: Record<string, {
      bezel: string;
      frameRadius: number;
      slot: readonly [number, number, number, number, number];
      notch?: readonly [number, number, number, number];
    }> = {
      iphone: { bezel: "#1A1A1C", frameRadius: 140, slot: [35, 28, 930, 944, 93], notch: [340, 22, 320, 18] },
      "android-phone": { bezel: "#202124", frameRadius: 110, slot: [28, 24, 944, 952, 70.8], notch: [482.5, 12, 35, 16] },
      tablet: { bezel: "#242426", frameRadius: 55, slot: [35, 35, 930, 930, 23.25] },
      desktop: { bezel: "#25262A", frameRadius: 25, slot: [25, 35, 950, 885, 11.4] },
      laptop: { bezel: "#202124", frameRadius: 22, slot: [30, 35, 940, 890, 9.4] },
      browser: { bezel: "#D1D5DB", frameRadius: 25, slot: [12, 80, 976, 902, 7.808] },
      tv: { bezel: "#17181B", frameRadius: 18, slot: [25, 25, 950, 920, 0.008 * 950] },
      watch: { bezel: "#1E1E20", frameRadius: 230, slot: [55, 45, 890, 910, 160.2] },
    };

    for (const [deviceType, expected] of Object.entries(legacy)) {
      const [x, y, width, height, cornerRadius] = expected.slot;
      const boxRatio = width / height;
      const cropWidth = boxRatio >= 1 ? 400 : 400 * boxRatio;
      const cropHeight = boxRatio >= 1 ? 400 / boxRatio : 400;
      const children = [
        {
          konva: "Rect",
          config: { x: 0, y: 0, width: 1000, height: 1000, fill: expected.bezel, cornerRadius: expected.frameRadius },
        },
        {
          konva: "Rect",
          config: { x, y, width, height, fill: "#000000", cornerRadius },
        },
        {
          konva: "Image",
          filter: undefined,
          config: {
            x, y, width, height, image: frameStub, cornerRadius,
            cropX: (400 - cropWidth) / 2,
            cropY: (400 - cropHeight) / 2,
            cropWidth,
            cropHeight,
          },
        },
      ];
      if (expected.notch) {
        const [notchX, notchY, notchWidth, notchHeight] = expected.notch;
        children.push({
          konva: "Rect",
          config: {
            x: notchX, y: notchY, width: notchWidth, height: notchHeight,
            fill: expected.bezel, cornerRadius: notchHeight / 2,
          },
        });
      }

      expect(elementToNodeConfig(
        { ...frame, deviceType: deviceType as DeviceFrameElement["deviceType"] },
        { images: frameCache },
      )).toEqual({
        konva: "Group",
        config: { id: "df1", x: 100, y: 50, rotation: 0, opacity: 1, width: 1000, height: 1000 },
        children,
      });
    }
  });

  it("composits body, slot background, clipped content image, and notch (box-local)", () => {
    const result = elementToNodeConfig({ ...frame, blur: 10 }, { images: frameCache });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.children.map((c) => c.konva)).toEqual(["Rect", "Rect", "Image", "Rect"]);

    // Frame body: full box, rounded silhouette.
    expect(result.children[0]!.config).toMatchObject({ x: 0, y: 0, width: 1000, height: 1000, cornerRadius: 140 });
    // Slot background: inset 3.5% x / 2.8% y, slot-rounded, opaque black.
    expect(result.children[1]!.config).toMatchObject({ x: 35, y: 28, width: 930, height: 944, cornerRadius: 93, fill: "#000000" });
    // Content image: fills the slot (cover), same slot rounding, the decoded image.
    expect(result.children[2]!.config).toMatchObject({ x: 35, y: 28, width: 930, height: 944, cornerRadius: 93, image: frameStub });
    expect(result.children[2]).toMatchObject({ filter: { kind: "blur", radius: 10 } });
    expect(result.children[0]).not.toHaveProperty("filter");
    // Notch: centred pill near the top.
    expect(result.children[3]!.config).toMatchObject({ x: 340, y: 22, width: 320, height: 18 });
  });

  it("shows a drop-target placeholder when the frame asset is missing", () => {
    const result = elementToNodeConfig(frame, { images: new Map() });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.children.map((c) => c.konva)).toEqual(["Rect", "Rect", "Rect", "Rect"]);
    expect(result.children[2]!.config).toMatchObject({ fill: "#374151", stroke: "#9CA3AF" });
  });
});
