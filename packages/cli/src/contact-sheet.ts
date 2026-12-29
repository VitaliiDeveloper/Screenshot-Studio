// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import sharp from "sharp";

/**
 * Vision models bill an image by its pixels up to a cap (about 2576 px on the long edge and 3.75 MP),
 * so a sheet that stays under the cap costs at most one full-size slide. Each tile gets about a
 * quarter of a phone slide's pixels, enough to read headlines and layout; edge gaps and small text
 * still need the full-size PNG.
 */
const MAX_SHEET_EDGE = 2560;
const MAX_SHEET_PIXELS = 3_600_000;
const MAX_TILE_PIXELS = 800_000;
const MAX_COLUMNS = 5;
const GAP = 16;
// Mid grey, so the edges of light and dark slides both show against it.
const BACKGROUND = { r: 128, g: 128, b: 128 };

export interface ContactSheet {
  png: Buffer;
  width: number;
  height: number;
  columns: number;
  /** Where each image landed, in input order. */
  tiles: readonly Placement[];
}

export interface Placement {
  width: number;
  height: number;
  left: number;
  top: number;
}

function layout(sizes: readonly { width: number; height: number }[], columns: number, scale: number) {
  const placements: Placement[] = [];
  let top = GAP;
  let width = 0;
  for (let start = 0; start < sizes.length; start += columns) {
    const row = sizes.slice(start, start + columns).map((size) => ({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
    }));
    const rowHeight = Math.max(...row.map((tile) => tile.height));
    let left = GAP;
    for (const tile of row) {
      placements.push({ ...tile, left, top: top + Math.floor((rowHeight - tile.height) / 2) });
      left += tile.width + GAP;
    }
    width = Math.max(width, left);
    top += rowHeight + GAP;
  }
  return { placements, width, height: top };
}

/** One downscaled image of `images` in reading order, at most `MAX_COLUMNS` to a row. */
export async function composeContactSheet(images: readonly Uint8Array[]): Promise<ContactSheet> {
  if (images.length === 0) throw new Error("A contact sheet needs at least one image");
  const sizes = await Promise.all(images.map(async (bytes) => {
    const { autoOrient } = await sharp(bytes).metadata();
    const scale = Math.min(1, Math.sqrt(MAX_TILE_PIXELS / (autoOrient.width * autoOrient.height)));
    return { width: autoOrient.width * scale, height: autoOrient.height * scale };
  }));
  const rows = Math.ceil(images.length / MAX_COLUMNS);
  const columns = Math.ceil(images.length / rows);

  let scale = 1;
  let sheet = layout(sizes, columns, scale);
  // The gaps do not shrink with the tiles, so a few rounds may be needed to get under the cap.
  for (let round = 0; round < 8; round += 1) {
    const fit = Math.min(MAX_SHEET_EDGE / Math.max(sheet.width, sheet.height), Math.sqrt(MAX_SHEET_PIXELS / (sheet.width * sheet.height)));
    if (fit >= 1) break;
    scale *= fit * 0.99;
    sheet = layout(sizes, columns, scale);
  }

  const tiles = await Promise.all(images.map(async (bytes, index) => {
    const { width, height, left, top } = sheet.placements[index]!;
    const input = await sharp(bytes).rotate().resize(width, height, { fit: "fill" }).png().toBuffer();
    return { input, left, top };
  }));
  const png = await sharp({
    create: { width: sheet.width, height: sheet.height, channels: 3, background: BACKGROUND },
  }).composite(tiles).png().toBuffer();
  return { png, width: sheet.width, height: sheet.height, columns, tiles: sheet.placements };
}
