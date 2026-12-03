// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { parseStoreSpecs } from "@screenshot-studio/core/export";
import { runAssetCommand } from "./asset-commands.js";
import { runInit } from "./init.js";
import { looksLikeSvg, rasterizeSvg } from "./svg-rasterize.js";

const storeSpecs = parseStoreSpecs(JSON.parse(
  await readFile(new URL("../../../store-specs.json", import.meta.url), "utf8"),
));

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

/** A 100x200 device outline with a transparent 80x180 screen hole (even-odd fill). */
const bezelSvg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200" viewBox="0 0 100 200">
  <path fill="#111111" fill-rule="evenodd" d="M0 0H100V200H0Z M10 10V190H90V10Z"/>
</svg>`;

async function alphaAt(png: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * info.channels + 3]!;
}

describe("rasterizeSvg", () => {
  it("renders at the requested width with the aspect ratio and transparency intact", async () => {
    const png = await rasterizeSvg(Buffer.from(bezelSvg), 400);
    const metadata = await sharp(png).metadata();
    expect(metadata).toMatchObject({ format: "png", width: 400, height: 800, hasAlpha: true });
    expect(await alphaAt(png, 200, 400)).toBe(0);
    expect(await alphaAt(png, 10, 400)).toBe(255);
  });

  it("defaults to the SVG's intrinsic size", async () => {
    expect(await sharp(await rasterizeSvg(Buffer.from(bezelSvg))).metadata())
      .toMatchObject({ width: 100, height: 200 });
  });

  it("does not follow references to other local files", async () => {
    const dir = await tempDir("svg-rasterize-external-");
    const red = join(dir, "red.png");
    await writeFile(red, await sharp({ create: { width: 10, height: 10, channels: 4, background: "#FF0000" } }).png().toBuffer());
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10">
      <image width="10" height="10" xlink:href="${pathToFileURL(red).href}"/></svg>`;
    let png: Buffer | undefined;
    try {
      png = await rasterizeSvg(Buffer.from(svg));
    } catch {
      // Refusing the document outright is equally safe.
    }
    if (png) expect(await alphaAt(png, 5, 5)).toBe(0);
  });

  it("rejects invalid documents and out-of-range widths", async () => {
    await expect(rasterizeSvg(Buffer.from("<svg"))).rejects.toThrow(/could not be read/);
    await expect(rasterizeSvg(Buffer.from(bezelSvg), 0)).rejects.toThrow(/--width must be an integer/);
    await expect(rasterizeSvg(Buffer.from(bezelSvg), 1.5)).rejects.toThrow(/--width must be an integer/);
    await expect(rasterizeSvg(Buffer.from(bezelSvg), 20_000)).rejects.toThrow(/--width must be an integer/);
  });

  it("recognizes SVG by name or by content", () => {
    expect(looksLikeSvg("Bezel.SVG", Buffer.from(""))).toBe(true);
    expect(looksLikeSvg("bezel.png", Buffer.from(`${String.fromCharCode(0xfeff)}  ${bezelSvg}`))).toBe(true);
    expect(looksLikeSvg("bezel.png", Buffer.from("<svg width='1'/>"))).toBe(true);
    expect(looksLikeSvg("bezel.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(looksLikeSvg("notes.txt", Buffer.from("<?xml version='1.0'?><note/>"))).toBe(false);
  });
});

describe("asset import of SVG artwork", () => {
  it("imports a rasterized PNG and reports it", async () => {
    const dir = await tempDir("svg-import-project-");
    await runInit(dir, "Svg Import", storeSpecs);
    const projectPath = join(dir, "app-store-screenshots.json");
    const before = await readFile(projectPath, "utf8");
    const outside = await tempDir("svg-import-source-");
    await writeFile(join(outside, "Device Bezel.svg"), bezelSvg);

    const output = await runAssetCommand(projectPath, ["import", join(outside, "Device Bezel.svg")], { width: "300" });
    const match = /^Imported (\S+\.png) \(rasterized from SVG\)$/.exec(output);
    expect(match).not.toBeNull();
    expect(await sharp(join(dir, match![1]!)).metadata()).toMatchObject({ format: "png", width: 300, height: 600 });
    await expect(readFile(projectPath, "utf8")).resolves.toBe(before);
  });

  it("rejects --width for raster sources and for other asset subcommands", async () => {
    const dir = await tempDir("svg-import-width-");
    await runInit(dir, "Svg Import", storeSpecs);
    const projectPath = join(dir, "app-store-screenshots.json");
    const outside = await tempDir("svg-import-raster-");
    await writeFile(join(outside, "a.png"), await sharp({ create: { width: 2, height: 2, channels: 3, background: "#FFFFFF" } }).png().toBuffer());
    await expect(runAssetCommand(projectPath, ["import", join(outside, "a.png")], { width: "10" }))
      .rejects.toThrow("--width applies only to SVG sources");
    await expect(runAssetCommand(projectPath, ["import", join(outside, "a.png")], { width: "ten" }))
      .rejects.toThrow("--width applies only to SVG sources");
    await writeFile(join(outside, "b.svg"), bezelSvg);
    await expect(runAssetCommand(projectPath, ["import", join(outside, "b.svg")], { width: "1e3" }))
      .rejects.toThrow("--width must be a positive whole number of pixels");
    await expect(runAssetCommand(projectPath, ["auto-crop", "a.png"], { width: "10" }))
      .rejects.toThrow("--width applies only to asset import");
  });
});
