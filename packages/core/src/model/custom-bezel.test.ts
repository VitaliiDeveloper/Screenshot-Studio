// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  BezelScreenDetectionError,
  createBezelGroup,
  defaultBezelPlacement,
  detectBezelScreenArea,
  parseBezelScreenArea,
  type RgbaRaster,
} from "./custom-bezel.js";
import { GroupElement } from "./schema.js";

interface Hole {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

/** An opaque rounded device on a transparent canvas with a rounded transparent screen hole. */
function bezelRaster(
  width: number,
  height: number,
  hole: Hole,
  options: { island?: Omit<Hole, "radius">; edgeAlpha?: number; outsideAlpha?: number } = {},
): RgbaRaster {
  const data = new Uint8Array(width * height * 4);
  const inRounded = (x: number, y: number, r: Hole) => {
    if (x < r.x || y < r.y || x >= r.x + r.width || y >= r.y + r.height) return false;
    const cx = Math.min(Math.max(x + 0.5, r.x + r.radius), r.x + r.width - r.radius);
    const cy = Math.min(Math.max(y + 0.5, r.y + r.radius), r.y + r.height - r.radius);
    return (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r.radius ** 2;
  };
  const body: Hole = { x: 2, y: 2, width: width - 4, height: height - 4, radius: 12 };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 20;
      data[offset + 1] = 20;
      data[offset + 2] = 22;
      let alpha = inRounded(x, y, body) ? 255 : options.outsideAlpha ?? 0;
      if (inRounded(x, y, hole)) alpha = 0;
      const island = options.island;
      if (island && x >= island.x && x < island.x + island.width && y >= island.y && y < island.y + island.height) {
        alpha = 255;
      }
      data[offset + 3] = alpha;
    }
  }
  if (options.edgeAlpha !== undefined) {
    // An anti-aliased ring just outside the hole's straight left edge.
    for (let y = hole.y + hole.radius; y < hole.y + hole.height - hole.radius; y += 1) {
      data[(y * width + hole.x - 1) * 4 + 3] = options.edgeAlpha;
    }
  }
  return { width, height, data };
}

const hole: Hole = { x: 10, y: 12, width: 80, height: 170, radius: 9 };

describe("detectBezelScreenArea", () => {
  it("returns the bounding box of the enclosed transparent screen, ignoring an opaque cutout", () => {
    const raster = bezelRaster(100, 194, hole, { island: { x: 38, y: 16, width: 24, height: 7 } });
    expect(detectBezelScreenArea(raster)).toEqual({ x: 10, y: 12, width: 80, height: 170 });
  });

  it("includes anti-aliased pixels at or below the transparency threshold", () => {
    const soft = bezelRaster(100, 194, hole, { edgeAlpha: 200 });
    expect(detectBezelScreenArea(soft)).toMatchObject({ x: 9, width: 81 });
    const nearlyOpaque = bezelRaster(100, 194, hole, { edgeAlpha: 252 });
    expect(detectBezelScreenArea(nearlyOpaque)).toMatchObject({ x: 10, width: 80 });
  });

  it("finds the screen from the centre column when an opaque decoration covers the centre", () => {
    const raster = bezelRaster(100, 194, hole, { island: { x: 40, y: 90, width: 20, height: 14 } });
    expect(detectBezelScreenArea(raster)).toEqual({ x: 10, y: 12, width: 80, height: 170 });
  });

  it("rejects images without a transparent centre, open screens, and implausibly small holes", () => {
    const opaque = bezelRaster(100, 194, { ...hole, width: 0, height: 0 });
    expect(() => detectBezelScreenArea(opaque)).toThrow(BezelScreenDetectionError);
    expect(() => detectBezelScreenArea(opaque)).toThrow(/no transparent screen area near its centre/);

    const open = bezelRaster(100, 194, { x: 10, y: 0, width: 80, height: 194, radius: 0 });
    expect(() => detectBezelScreenArea(open)).toThrow(/reaches the edge/);

    const pinhole = bezelRaster(100, 194, { x: 45, y: 92, width: 10, height: 10, radius: 2 });
    expect(() => detectBezelScreenArea(pinhole)).toThrow(/too small to be the screen/);
  });

  it("validates raster shape and the threshold", () => {
    expect(() => detectBezelScreenArea({ width: 2, height: 2, data: new Uint8Array(15) })).toThrow(RangeError);
    expect(() => detectBezelScreenArea({ width: 0, height: 2, data: new Uint8Array(0) })).toThrow(RangeError);
    expect(() => detectBezelScreenArea(bezelRaster(100, 194, hole), { maxScreenAlpha: 255 })).toThrow(RangeError);
  });
});

describe("parseBezelScreenArea", () => {
  it("parses four comma-separated numbers and rejects anything else", () => {
    expect(parseBezelScreenArea("10, 12,80,170.5")).toEqual({ x: 10, y: 12, width: 80, height: 170.5 });
    for (const bad of ["10,12,80", "10,12,80,170,1", "a,1,2,3", "1,,2,3", ""]) {
      expect(() => parseBezelScreenArea(bad), bad).toThrow(/x,y,width,height/);
    }
  });
});

describe("createBezelGroup", () => {
  const ids = () => {
    let next = 0;
    return () => `id-${(next += 1)}`;
  };

  it("places the screenshot under the bezel at one uniform scale inside a schema-valid group", () => {
    const group = createBezelGroup({
      bezel: { assetUrl: "assets/images/bezel.png", width: 1000, height: 2000 },
      screen: { x: 60, y: 50, width: 880, height: 1900 },
      screenshotAssetUrl: "assets/shot.png",
      screenRadius: 100,
      placement: { x: 100, y: 200, width: 500 },
      createId: ids(),
    });
    expect(GroupElement.parse(group)).toEqual(group);
    expect(group).toMatchObject({ type: "group", x: 100, y: 200, width: 500, height: 1000, name: "Device bezel" });
    expect(group.children).toHaveLength(2);
    expect(group.children[0]).toMatchObject({
      type: "screenshot",
      name: "Screen",
      assetUrl: "assets/shot.png",
      x: 30,
      y: 25,
      width: 440,
      height: 950,
      fit: "cover",
      cornerRadius: 50,
    });
    expect(group.children[1]).toMatchObject({
      type: "image",
      name: "Bezel",
      assetUrl: "assets/images/bezel.png",
      x: 0,
      y: 0,
      width: 500,
      height: 1000,
      fit: "contain",
    });
    expect(new Set([group.id, ...group.children.map(({ id }) => id)]).size).toBe(3);
  });

  it("defaults to square screenshot corners and caps an oversized radius", () => {
    const base = {
      bezel: { assetUrl: "assets/b.png", width: 100, height: 200 },
      screen: { x: 10, y: 10, width: 80, height: 180 },
      screenshotAssetUrl: "assets/s.png",
      placement: { x: 0, y: 0, width: 100 },
    };
    expect(createBezelGroup(base).children[0]).toMatchObject({ cornerRadius: 0 });
    expect(createBezelGroup({ ...base, screenRadius: 500 }).children[0]).toMatchObject({ cornerRadius: 40 });
  });

  it("rejects screen areas outside the bezel and invalid placement or radius", () => {
    const base = {
      bezel: { assetUrl: "assets/b.png", width: 100, height: 200 },
      screen: { x: 10, y: 10, width: 80, height: 180 },
      screenshotAssetUrl: "assets/s.png",
      placement: { x: 0, y: 0, width: 100 },
    };
    expect(() => createBezelGroup({ ...base, screen: { x: 30, y: 10, width: 80, height: 180 } }))
      .toThrow(/must lie inside the 100x200 bezel image/);
    expect(() => createBezelGroup({ ...base, screen: { x: 10, y: 10, width: 0, height: 180 } })).toThrow(RangeError);
    expect(() => createBezelGroup({ ...base, placement: { x: 0, y: 0, width: -5 } })).toThrow(RangeError);
    expect(() => createBezelGroup({ ...base, screenRadius: -1 })).toThrow(RangeError);
    expect(() => createBezelGroup({ ...base, bezel: { ...base.bezel, width: 0 } })).toThrow(RangeError);
  });
});

describe("defaultBezelPlacement", () => {
  it("centres a portrait device at 80% of the artboard height", () => {
    expect(defaultBezelPlacement({ width: 1000, height: 2000 }, { width: 1320, height: 2868 }))
      .toEqual({ x: (1320 - 1147.2) / 2, y: (2868 - 2294.4) / 2, width: 1147.2 });
  });

  it("caps a wide device at 90% of the artboard width", () => {
    const placement = defaultBezelPlacement({ width: 3000, height: 2000 }, { width: 1320, height: 2868 });
    expect(placement.width).toBeCloseTo(1188, 9);
    expect(placement.x).toBeCloseTo(66, 9);
  });
});
