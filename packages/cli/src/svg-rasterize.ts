// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import sharp from "sharp";
import { MAX_IMAGE_PIXELS } from "@screenshot-studio/core/export";
import { ProjectImageValidationError } from "./project-image-service.js";

/** Largest raster width `asset import --width` accepts for an SVG source. */
export const MAX_SVG_RASTER_WIDTH = 16_384;

const SVG_DENSITY_RANGE = { min: 1, max: 100_000 } as const;

/** True for a `.svg` name or bytes that open with an XML/SVG root, so a renamed file is still caught. */
export function looksLikeSvg(filename: string, bytes: Uint8Array): boolean {
  if (/\.svgz?$/i.test(filename)) return true;
  const head = Buffer.from(bytes.subarray(0, 512)).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  return head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"));
}

/**
 * Rasterizes vector artwork, such as a vendor's SVG device bezel, to a PNG the project can
 * reference; the renderer only draws raster project images. The SVG is decoded from memory with no
 * base path, so references to other local files or URLs are not followed (inline data URIs still
 * render). Transparency is preserved, which bezel screen detection relies on.
 */
export async function rasterizeSvg(bytes: Uint8Array, width?: number): Promise<Buffer> {
  if (width !== undefined && (!Number.isInteger(width) || width < 1 || width > MAX_SVG_RASTER_WIDTH)) {
    throw new ProjectImageValidationError(`--width must be an integer from 1 to ${MAX_SVG_RASTER_WIDTH}`);
  }
  let intrinsic: { width: number; height: number };
  try {
    const metadata = await sharp(bytes, { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    if (metadata.format !== "svg" || !metadata.width || !metadata.height) throw new Error("not svg");
    intrinsic = { width: metadata.width, height: metadata.height };
  } catch {
    throw new ProjectImageValidationError("SVG file could not be read; check that it is a valid SVG image");
  }
  const targetWidth = width ?? intrinsic.width;
  const targetHeight = Math.max(1, Math.round(targetWidth * intrinsic.height / intrinsic.width));
  if (targetWidth > MAX_SVG_RASTER_WIDTH || targetWidth * targetHeight > MAX_IMAGE_PIXELS) {
    throw new ProjectImageValidationError(
      `SVG would rasterize to ${targetWidth}x${targetHeight}; choose a smaller --width`,
    );
  }
  // Rendering at the target density keeps edges crisp instead of upscaling a 72 dpi raster.
  const density = Math.min(SVG_DENSITY_RANGE.max, Math.max(SVG_DENSITY_RANGE.min, 72 * targetWidth / intrinsic.width));
  try {
    return await sharp(bytes, { density, failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS })
      .resize({ width: targetWidth, height: targetHeight, fit: "fill" })
      .png()
      .toBuffer();
  } catch {
    throw new ProjectImageValidationError("SVG file could not be rasterized");
  }
}
