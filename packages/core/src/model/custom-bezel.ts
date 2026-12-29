// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createImageElement, createScreenshotElement } from "./factories.js";
import type { GroupElement } from "./schema.js";

/**
 * User-supplied device bezels (for example official artwork from a vendor's marketing resources)
 * are ordinary project images. They are composed with a screenshot as a one-level group: the
 * screenshot fills the bezel's screen area underneath and the bezel image is drawn on top, so the
 * bezel's own opaque frame, cutout, and corner shapes mask the screenshot. No frame preset, schema
 * field, or renderer path is involved; the shared renderer already draws both leaf types.
 */

/** Screen area in bezel-image pixels, measured from the image's top-left corner. */
export interface BezelScreenArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Decoded 8-bit RGBA pixels, row-major with no padding. */
export interface RgbaRaster {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface DetectBezelScreenOptions {
  /** Pixels at or below this alpha count as the transparent screen. Defaults to 250. */
  readonly maxScreenAlpha?: number;
  /** Smallest plausible screen, as a fraction of the image area. Defaults to 0.1. */
  readonly minAreaFraction?: number;
}

/** Detection keeps one byte and one 32-bit index per pixel; larger images take an explicit area. */
export const MAX_DETECTION_PIXELS = 40_000_000;

export class BezelScreenDetectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BezelScreenDetectionError";
  }
}

function assertRaster(raster: RgbaRaster): void {
  if (!Number.isInteger(raster.width) || !Number.isInteger(raster.height) || raster.width < 1 || raster.height < 1) {
    throw new RangeError("Bezel raster dimensions must be positive integers");
  }
  if (raster.data.length !== raster.width * raster.height * 4) {
    throw new RangeError("Bezel raster data must hold exactly width x height RGBA pixels");
  }
}

/**
 * Finds the transparent screen opening of a bezel image: the transparent region connected to the
 * image centre (or the nearest transparent pixel on the centre column), which must be enclosed by
 * the frame. Opaque islands inside it, such as a camera cutout, do not shrink the result because only
 * the region's bounding box is returned. The bounding box is the screenshot's placement: it covers
 * every transparent screen pixel, and its corners fall under the frame's opaque rounded corners.
 */
export function detectBezelScreenArea(
  raster: RgbaRaster,
  options: DetectBezelScreenOptions = {},
): BezelScreenArea {
  assertRaster(raster);
  const maxAlpha = options.maxScreenAlpha ?? 250;
  const minAreaFraction = options.minAreaFraction ?? 0.1;
  if (!Number.isInteger(maxAlpha) || maxAlpha < 0 || maxAlpha > 254) {
    throw new RangeError("maxScreenAlpha must be an integer from 0 to 254");
  }
  const { width, height, data } = raster;
  if (width * height > MAX_DETECTION_PIXELS) {
    throw new BezelScreenDetectionError(
      `The ${width}x${height} bezel image is too large for automatic screen detection`,
    );
  }
  const transparent = (index: number) => data[index * 4 + 3]! <= maxAlpha;

  const centerX = Math.floor(width / 2);
  const centerY = Math.floor(height / 2);
  let seed = -1;
  // Search the middle half of the centre column so an opaque centre decoration is tolerated.
  for (let offset = 0; offset <= Math.floor(height / 4) && seed < 0; offset += 1) {
    for (const y of [centerY - offset, centerY + offset]) {
      if (y >= 0 && y < height && transparent(y * width + centerX)) {
        seed = y * width + centerX;
        break;
      }
    }
  }
  if (seed < 0) {
    throw new BezelScreenDetectionError(
      "The bezel image has no transparent screen area near its centre (a JPEG or a flattened image has none)",
    );
  }

  const visited = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let top = 0;
  stack[top++] = seed;
  visited[seed] = 1;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let area = 0;
  while (top > 0) {
    const index = stack[--top]!;
    const x = index % width;
    const y = (index - x) / width;
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
      throw new BezelScreenDetectionError(
        "The transparent screen area reaches the edge of the bezel image, so it is not enclosed by a frame",
      );
    }
    area += 1;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    for (const next of [index - 1, index + 1, index - width, index + width]) {
      if (visited[next] === 0 && transparent(next)) {
        visited[next] = 1;
        stack[top++] = next;
      }
    }
  }

  const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  if (box.width * box.height < minAreaFraction * width * height || area < 0.5 * box.width * box.height) {
    throw new BezelScreenDetectionError(
      `The transparent area found at the centre (${box.width}x${box.height} at ${box.x},${box.y}) is too small to be the screen`,
    );
  }
  return box;
}

/** Parses `x,y,width,height` in bezel pixels. */
export function parseBezelScreenArea(value: string): BezelScreenArea {
  const parts = value.split(",").map((part) => part.trim());
  const numbers = parts.map(Number);
  if (parts.length !== 4 || parts.some((part) => part === "") || numbers.some((number) => !Number.isFinite(number))) {
    throw new Error(`Screen area must be four numbers x,y,width,height; got "${value}"`);
  }
  const [x, y, width, height] = numbers as [number, number, number, number];
  return { x, y, width, height };
}

export function assertBezelScreenArea(screen: BezelScreenArea, bezel: { width: number; height: number }): void {
  const { x, y, width, height } = screen;
  if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) {
    throw new RangeError("Screen area needs finite x and y and a positive width and height");
  }
  if (x < 0 || y < 0 || x + width > bezel.width || y + height > bezel.height) {
    throw new RangeError(
      `Screen area ${width}x${height} at ${x},${y} must lie inside the ${bezel.width}x${bezel.height} bezel image`,
    );
  }
}

export interface CreateBezelGroupInput {
  readonly bezel: { readonly assetUrl: string; readonly width: number; readonly height: number };
  readonly screen: BezelScreenArea;
  readonly screenshotAssetUrl: string;
  /** Screenshot corner radius in bezel pixels; 0 is always safe under an opaque frame. */
  readonly screenRadius?: number;
  /** Device placement in artboard pixels; the height follows the bezel's aspect ratio. */
  readonly placement: { readonly x: number; readonly y: number; readonly width: number };
  readonly createId?: () => string;
}

/** Builds the screenshot-under-bezel group at one uniform scale, so the screen area never drifts. */
export function createBezelGroup(input: CreateBezelGroupInput): GroupElement {
  const { bezel, screen, placement } = input;
  if (!(bezel.width > 0 && bezel.height > 0 && Number.isFinite(bezel.width) && Number.isFinite(bezel.height))) {
    throw new RangeError("Bezel image dimensions must be positive");
  }
  assertBezelScreenArea(screen, bezel);
  if (![placement.x, placement.y, placement.width].every(Number.isFinite) || placement.width <= 0) {
    throw new RangeError("Bezel placement needs finite x and y and a positive width");
  }
  const radius = input.screenRadius ?? 0;
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError("Screen radius must be zero or positive");
  const createId = input.createId ?? (() => crypto.randomUUID());
  const scale = placement.width / bezel.width;
  const height = bezel.height * scale;

  const screenshot = createScreenshotElement({
    id: createId(),
    assetUrl: input.screenshotAssetUrl,
    x: screen.x * scale,
    y: screen.y * scale,
    width: screen.width * scale,
    height: screen.height * scale,
    fit: "cover",
    cornerRadius: Math.min(radius * scale, (Math.min(screen.width, screen.height) * scale) / 2),
  });
  const image = createImageElement({
    id: createId(),
    assetUrl: bezel.assetUrl,
    x: 0,
    y: 0,
    width: placement.width,
    height,
    fit: "contain",
  });
  return {
    id: createId(),
    type: "group",
    name: "Device bezel",
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height,
    rotation: 0,
    opacity: 1,
    locked: false,
    visible: true,
    children: [{ ...screenshot, name: "Screen" }, { ...image, name: "Bezel" }],
  };
}

/** Default placement: the device fills 80% of the artboard height, capped at 90% of its width, centred. */
export function defaultBezelPlacement(
  bezel: { width: number; height: number },
  artboard: { width: number; height: number },
): { x: number; y: number; width: number } {
  const aspect = bezel.width / bezel.height;
  const width = Math.min(artboard.height * 0.8 * aspect, artboard.width * 0.9);
  const height = width / aspect;
  return { x: (artboard.width - width) / 2, y: (artboard.height - height) / 2, width };
}
