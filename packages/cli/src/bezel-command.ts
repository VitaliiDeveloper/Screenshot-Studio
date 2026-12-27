// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import sharp from "sharp";
import { MAX_IMAGE_PIXELS } from "@screenshot-studio/core/export";
import {
  BezelScreenDetectionError,
  createBezelGroup,
  defaultBezelPlacement,
  detectBezelScreenArea,
  parseBezelScreenArea,
  parseProject,
  type BezelScreenArea,
  type RgbaRaster,
} from "@screenshot-studio/core/model";
import type { ProjectLockOptions } from "@screenshot-studio/core/storage";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectMediaFile } from "./project-media-file.js";
import { updateProjectFile } from "./project-io.js";

export const BEZEL_USAGE =
  "bezel <screen> <bezel-image> --screenshot <path> [--screen-area x,y,width,height] [--screen-radius <px>] [--x <px>] [--y <px>] [--width <px>]";

/** Flags only `element bezel` reads. */
export const BEZEL_FLAGS = ["screenshot", "screen-area", "screen-radius", "x", "y", "width"] as const;

export interface BezelAction {
  kind: "bezel";
  screen: string;
  bezel: string;
  screenshot: string;
  screenArea?: BezelScreenArea;
  screenRadius?: number;
  x?: number;
  y?: number;
  width?: number;
}

function numberFlag(flags: Record<string, string>, name: string, check: (value: number) => boolean, rule: string) {
  const raw = flags[name];
  if (raw === undefined) return undefined;
  const value = raw.trim() === "" ? Number.NaN : Number(raw);
  if (!Number.isFinite(value) || !check(value)) throw new Error(`--${name} must be ${rule}; got "${raw}"`);
  return value;
}

export function resolveBezelAction(
  screen: string,
  bezel: string,
  flags: Record<string, string>,
): BezelAction {
  const screenshot = flags.screenshot;
  if (!screenshot) {
    throw new Error("element bezel requires --screenshot <path>, the project image shown on the device screen");
  }
  return {
    kind: "bezel",
    screen,
    bezel,
    screenshot,
    screenArea: flags["screen-area"] === undefined ? undefined : parseBezelScreenArea(flags["screen-area"]),
    screenRadius: numberFlag(flags, "screen-radius", (value) => value >= 0, "zero or a positive number"),
    x: numberFlag(flags, "x", () => true, "a number"),
    y: numberFlag(flags, "y", () => true, "a number"),
    width: numberFlag(flags, "width", (value) => value > 0, "a positive number"),
  };
}

/**
 * Decodes the bezel exactly as the browser renderer sees it: EXIF orientation applied, so its
 * pixel size and the screen area share the displayed coordinate system.
 */
export async function decodeBezelRaster(bytes: Uint8Array): Promise<RgbaRaster> {
  const { data, info } = await sharp(bytes, { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error(`Bezel image decoded to ${info.channels} channels, expected RGBA`);
  return { width: info.width, height: info.height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

function detectScreenArea(raster: RgbaRaster): BezelScreenArea {
  try {
    return detectBezelScreenArea(raster);
  } catch (error) {
    if (!(error instanceof BezelScreenDetectionError)) throw error;
    throw new Error(
      `${error.message}. Pass --screen-area x,y,width,height in bezel pixels to place the screen yourself.`,
      { cause: error },
    );
  }
}

export async function runBezelCommand(
  projectPath: string,
  action: BezelAction,
  layoutReference: string | undefined,
  lockOptions: ProjectLockOptions = {},
): Promise<string> {
  const bezelBytes = await loadProjectMediaFile(projectPath, action.bezel);
  await loadProjectMediaFile(projectPath, action.screenshot);
  const raster = await decodeBezelRaster(bezelBytes);
  const screenArea = action.screenArea ?? detectScreenArea(raster);
  const bezel = { assetUrl: action.bezel, width: raster.width, height: raster.height };

  const { value } = await updateProjectFile(projectPath, (project) => {
    const next = structuredClone(project);
    const screen = resolveMutationLayout(next, layoutReference).screens.find(({ id }) => id === action.screen);
    if (!screen) throw new Error(`Unknown screen "${action.screen}"`);
    const fallback = defaultBezelPlacement(bezel, screen.artboard);
    const group = createBezelGroup({
      bezel,
      screen: screenArea,
      screenshotAssetUrl: action.screenshot,
      screenRadius: action.screenRadius,
      placement: { x: action.x ?? fallback.x, y: action.y ?? fallback.y, width: action.width ?? fallback.width },
    });
    screen.elements.push(group);
    const [screenshot, image] = group.children;
    const area = `${screenArea.width}x${screenArea.height} at ${screenArea.x},${screenArea.y}`;
    return {
      project: parseProject(next),
      value: [
        `Added device bezel ${action.screen}/${group.id} (${Math.round(group.width)}x${Math.round(group.height)})`,
        `  screen area ${area} of the ${raster.width}x${raster.height} bezel${action.screenArea ? "" : " (detected)"}`,
        `  screenshot ${screenshot!.id}, bezel image ${image!.id}`,
      ].join("\n"),
    };
  }, lockOptions);
  return value;
}
