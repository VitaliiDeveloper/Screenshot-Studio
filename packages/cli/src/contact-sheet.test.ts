// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { composeContactSheet } from "./contact-sheet.js";

const solid = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

async function pixel(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return [...data.subarray(offset, offset + 3)];
}

describe("composeContactSheet", () => {
  it("lays images out in reading order on a grey ground", async () => {
    const sheet = await composeContactSheet(await Promise.all([
      solid(1206, 2622, "#ff0000"),
      solid(1206, 2622, "#00ff00"),
      solid(1080, 1920, "#0000ff"),
    ]));

    expect(sheet.columns).toBe(3);
    const centres = await Promise.all(sheet.tiles.map((tile) =>
      pixel(sheet.png, tile.left + Math.floor(tile.width / 2), tile.top + Math.floor(tile.height / 2))));
    expect(centres).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255]]);
    expect(sheet.tiles[0]!.left).toBeLessThan(sheet.tiles[1]!.left);
    expect(await pixel(sheet.png, 4, 4)).toEqual([128, 128, 128]);
  });

  // About 2576 px on the long edge and 3.75 MP is where a vision model starts to downscale and bill the cap.
  it("wraps a long set into balanced rows that stay under the vision cap", async () => {
    for (const [count, columns] of [[8, 4], [10, 5], [6, 3]] as const) {
      const slide = await solid(1206, 2622, "#ffffff");
      const sheet = await composeContactSheet(Array.from({ length: count }, () => slide));

      expect(sheet.columns).toBe(columns);
      expect(Math.max(sheet.width, sheet.height)).toBeLessThanOrEqual(2560);
      expect(sheet.width * sheet.height).toBeLessThanOrEqual(3_600_000);
      const { width, height } = await sharp(sheet.png).metadata();
      expect([width, height]).toEqual([sheet.width, sheet.height]);
    }
  });

  it("shrinks one phone slide to about a quarter of its pixels and keeps a small image as it is", async () => {
    const [phone] = (await composeContactSheet([await solid(1206, 2622, "#ffffff")])).tiles;
    expect(phone!.width * phone!.height).toBeLessThan(810_000);
    expect(phone!.width * phone!.height).toBeGreaterThan(750_000);

    const [small] = (await composeContactSheet([await solid(200, 300, "#ffffff")])).tiles;
    expect([small!.width, small!.height]).toEqual([200, 300]);
  });

  it("refuses an empty set", async () => {
    await expect(composeContactSheet([])).rejects.toThrow("at least one image");
  });
});
