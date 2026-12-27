// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect } from "vitest";
import { elementToNodeConfig, type ImageCache } from "./node-config.js";
import type { ImageElement, ScreenshotElement } from "@screenshot-studio/core/model";

const shot: ScreenshotElement = {
  id: "p1", type: "screenshot", x: 10, y: 20, width: 200, height: 100,
  rotation: 0, opacity: 1, locked: false, visible: true,
  assetUrl: "a.png", fit: "cover", cornerRadius: 12,
};

// A 400×400 stub image — only width/height are read by the mapper.
const stubImage = { width: 400, height: 400 } as unknown as HTMLImageElement;
const cache: ImageCache = new Map([["a.png", stubImage]]);

describe("elementToNodeConfig — screenshot", () => {
  it("maps a cover screenshot to a logical Group with crop and cornerRadius", () => {
    const result = elementToNodeConfig({ ...shot, blur: 12 }, { images: cache });
    expect(result.konva).toBe("Group");
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.config).toMatchObject({
      id: "p1", x: 10, y: 20, width: 200, height: 100,
    });
    expect(result.children.map((child) => child.konva)).toEqual(["Rect", "Image"]);
    expect(result.children[0]!.config).toMatchObject({ x: 0, y: 0, width: 200, height: 100, fill: "rgba(0,0,0,0)" });
    // 200×100 box (2:1) over a 400×400 image → keep full width, crop to half height, centred.
    expect(result.children[1]!.config).toMatchObject({
      x: 0, y: 0, width: 200, height: 100, cornerRadius: 12, image: stubImage,
      cropX: 0, cropY: 100, cropWidth: 400, cropHeight: 200,
    });
    expect(result.children[1]).toMatchObject({ filter: { kind: "blur", radius: 12 } });
  });

  it("maps a contain screenshot to a centred fitted box, no crop", () => {
    const result = elementToNodeConfig({ ...shot, fit: "contain" }, { images: cache });
    expect(result.konva).toBe("Group");
    if (result.konva !== "Group") throw new Error("expected Group");
    // 400×400 image in a 200×100 box → scale 0.25 → drawn 100×100, centred horizontally in 200.
    expect(result.children[1]!.config).toMatchObject({ x: 50, y: 0, width: 100, height: 100 });
    expect((result.children[1]!.config as Record<string, unknown>).cropWidth).toBeUndefined();
  });

  it("maps a native screenshot to its inset source rect at the same size, never scaled", () => {
    const result = elementToNodeConfig({
      ...shot,
      fit: "native",
      width: 380,
      height: 330,
      nativeInsets: { top: 40, right: 0, bottom: 30, left: 20 },
    }, { images: cache });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.children[1]!.config).toMatchObject({
      x: 0, y: 0, width: 380, height: 330, cropX: 20, cropY: 40, cropWidth: 380, cropHeight: 330,
    });
  });

  it("clips a native screenshot to a smaller box instead of shrinking it", () => {
    const result = elementToNodeConfig({ ...shot, fit: "native" }, { images: cache });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.children[1]!.config).toMatchObject({
      width: 200, height: 100, cropX: 0, cropY: 0, cropWidth: 200, cropHeight: 100,
    });
  });

  it("applies normalized focal point and zoom only to cover", () => {
    const cropped = elementToNodeConfig({
      ...shot,
      crop: { x: 1, y: 0, zoom: 2 },
    }, { images: cache });
    if (cropped.konva !== "Group") throw new Error("expected Group");
    expect(cropped.children[1]!.config).toMatchObject({
      cropX: 200, cropY: 0, cropWidth: 200, cropHeight: 100,
    });

    const contained = elementToNodeConfig({
      ...shot,
      fit: "contain",
      crop: { x: 1, y: 0, zoom: 4 },
    }, { images: cache });
    if (contained.konva !== "Group") throw new Error("expected Group");
    expect(contained.children[1]!.config).toMatchObject({ x: 50, y: 0, width: 100, height: 100 });
    expect((contained.children[1]!.config as Record<string, unknown>).cropWidth).toBeUndefined();
  });

  it("maps a missing image to a grey placeholder rect", () => {
    const result = elementToNodeConfig(shot, { images: new Map() });
    expect(result.konva).toBe("Rect");
    expect(result.config).toMatchObject({ id: "p1", width: 200, height: 100, cornerRadius: 12 });
  });
});

describe("elementToNodeConfig — decorative image", () => {
  const image: ImageElement = {
    ...shot,
    id: "decor",
    type: "image",
    fit: "contain",
  };

  it("uses the shared deterministic contain mapping and preserves alpha-bearing image input", () => {
    const result = elementToNodeConfig({ ...image, blur: 6 }, { images: cache });
    if (result.konva !== "Group") throw new Error("expected Group");
    expect(result.config).toMatchObject({ id: "decor", x: 10, y: 20, width: 200, height: 100 });
    expect(result.children[1]).toMatchObject({
      konva: "Image",
      config: { x: 50, y: 0, width: 100, height: 100, image: stubImage, cornerRadius: 12 },
      filter: { kind: "blur", radius: 6 },
    });
  });

  it("uses the screenshot placeholder contract when the asset is unavailable", () => {
    expect(elementToNodeConfig(image, { images: new Map() })).toMatchObject({
      konva: "Rect",
      config: { id: "decor", fill: "#CCCCCC", cornerRadius: 12 },
    });
  });
});
