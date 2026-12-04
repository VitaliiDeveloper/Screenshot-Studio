// SPDX-License-Identifier: Apache-2.0
import {
  BezelScreenDetectionError,
  createBezelGroup,
  detectBezelScreenArea,
  getLayout,
  MAX_DETECTION_PIXELS,
  type BezelScreenArea,
  type GroupElement,
  type ImageElement,
  type Project,
  type RgbaRaster,
  type Screen,
  type ScreenshotElement,
} from "@screenshot-studio/core/model";
import type { SelectionRef } from "./editor-selection.js";

/**
 * Editor side of user-supplied official bezels (docs/editor.md). The editor composes the same
 * screenshot-under-bezel group as `screenshots element bezel`: it detects the screen area with the
 * core `detectBezelScreenArea` and builds the group with the core `createBezelGroup`, so the two
 * entry points never drift. Only the placement source differs: the editor keeps the bezel where the
 * image layer already shows it, which equals the CLI's `--x`, `--y`, and `--width`.
 */

/** A selection the Inspector can compose: one image (the bezel) and one screenshot on one screen. */
export interface OfficialBezelCandidate {
  screenId: string;
  bezel: ImageElement;
  screenshot: ScreenshotElement;
}

/**
 * The bezel image and screenshot of the selection, or null unless it is exactly one top-level image
 * layer and one top-level screenshot layer on the same screen.
 */
export function officialBezelCandidate(
  project: Project,
  layoutId: string,
  selectedItems: readonly SelectionRef[],
): OfficialBezelCandidate | null {
  if (selectedItems.length !== 2) return null;
  const [first, second] = selectedItems as [SelectionRef, SelectionRef];
  if (first.screenId !== second.screenId) return null;
  const screen = getLayout(project, layoutId).screens.find((candidate) => candidate.id === first.screenId);
  if (!screen) return null;
  // Top-level only: the composed group replaces both layers, and groups do not nest.
  const elements = [first, second].map(({ elementId }) => screen.elements.find((element) => element.id === elementId));
  const bezel = elements.find((element): element is ImageElement => element?.type === "image");
  const screenshot = elements.find((element): element is ScreenshotElement => element?.type === "screenshot");
  return bezel && screenshot ? { screenId: screen.id, bezel, screenshot } : null;
}

/**
 * Device placement that keeps the bezel where the image layer draws it: the bezel's aspect ratio
 * contained in the layer box and centred, which is exactly what an image layer's `contain` fit
 * shows. A `cover` layer or a box of another aspect ratio gets the largest upright bezel inside it.
 */
export function bezelPlacementInBox(
  box: { x: number; y: number; width: number; height: number },
  bezel: { width: number; height: number },
): { x: number; y: number; width: number } {
  const scale = Math.min(box.width / bezel.width, box.height / bezel.height);
  const width = bezel.width * scale;
  const height = bezel.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width };
}

export interface ComposeOfficialBezelInput {
  /** Decoded pixel size of the bezel image, as the renderer draws it. */
  bezelSize: { width: number; height: number };
  screenArea: BezelScreenArea;
  createId?: () => string;
}

/**
 * Replace the candidate's image and screenshot layers with the core bezel group, at the stacking
 * position of the upper of the two, so layers above both stay above the device.
 */
export function composeOfficialBezel(
  screen: Screen,
  candidate: OfficialBezelCandidate,
  { bezelSize, screenArea, createId }: ComposeOfficialBezelInput,
): { screen: Screen; group: GroupElement } {
  const group = createBezelGroup({
    bezel: { assetUrl: candidate.bezel.assetUrl, ...bezelSize },
    screen: screenArea,
    screenshotAssetUrl: candidate.screenshot.assetUrl,
    placement: bezelPlacementInBox(candidate.bezel, bezelSize),
    createId,
  });
  const ids = new Set([candidate.bezel.id, candidate.screenshot.id]);
  const highestIndex = Math.max(...screen.elements.map((element, index) => (ids.has(element.id) ? index : -1)));
  const elements = screen.elements.filter((element) => !ids.has(element.id));
  const insertionIndex = screen.elements.slice(0, highestIndex + 1).filter((element) => !ids.has(element.id)).length;
  elements.splice(insertionIndex, 0, group);
  return { screen: { ...screen, elements }, group };
}

/** Everything the canvas readback needs from a decoded image: its oriented, decoded pixel size. */
export interface DecodedBezelImage {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
}

interface RasterCanvas {
  width: number;
  height: number;
  getContext(type: "2d", options: { willReadFrequently: boolean }): {
    drawImage(image: never, x: number, y: number): void;
    getImageData(x: number, y: number, width: number, height: number): { data: Uint8ClampedArray };
  } | null;
}

/**
 * RGBA pixels of a decoded project image for `detectBezelScreenArea`. Browsers draw an image with
 * its EXIF orientation applied, the same orientation the CLI decodes with `sharp().rotate()`. Only
 * alpha is read, so canvas colour management cannot change the detected area.
 */
export function readBezelRaster(
  image: DecodedBezelImage,
  createCanvas: () => RasterCanvas = () => document.createElement("canvas") as unknown as RasterCanvas,
): RgbaRaster {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (width < 1 || height < 1) throw new BezelScreenDetectionError("The bezel image has no decoded pixels");
  // Checked before allocating a canvas, with the message detection itself gives for this case.
  if (width * height > MAX_DETECTION_PIXELS) {
    throw new BezelScreenDetectionError(`The ${width}x${height} bezel image is too large for automatic screen detection`);
  }
  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("This browser cannot read image pixels for bezel detection");
  context.drawImage(image as never, 0, 0);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** Detects the bezel's screen area, turning a detection failure into the Inspector's next action. */
export function detectOfficialBezelScreen(raster: RgbaRaster): BezelScreenArea {
  try {
    return detectBezelScreenArea(raster);
  } catch (error) {
    if (!(error instanceof BezelScreenDetectionError)) throw error;
    throw new BezelScreenDetectionError(
      `${error.message}. Use a PNG bezel with a transparent screen, or run screenshots element bezel with --screen-area.`,
    );
  }
}
