// SPDX-License-Identifier: Apache-2.0
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { leadStoreSizeId, listStoreTargets, parseStoreSpecs, safeStoreSizePathToken } from "../packages/core/src/export/index.ts";
import { listBuiltInTemplatePacks } from "../packages/core/src/templates/index.ts";
import { listBuiltInDesignPacks } from "../packages/core/src/themes/index.ts";

/**
 * Builds the static landing page from `site/` into `dist/site`. The gallery is never committed: it is
 * copied from the tracked Linux golden references, one lead-size LTR render per built-in screen pack,
 * so the page always shows what the current renderer draws. A missing reference fails the build.
 */

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const GALLERY_MARKER = "<!-- gallery -->";
const FONT_FILES = ["screenshot-studio-display-extrabold-v1.woff2", "OFL-Inter.txt"];

export interface SiteBuildOptions {
  siteDir?: string;
  goldenDir?: string;
  storeSpecsPath?: string;
  fontsDir?: string;
  outDir?: string;
}

export interface GalleryEntry {
  packId: string;
  packName: string;
  designId: string;
  width: number;
  height: number;
  file: string;
  imageWidth: number;
  imageHeight: number;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function pngSize(path: string): { width: number; height: number } {
  const header = readFileSync(path).subarray(0, 24);
  if (header.toString("latin1", 12, 16) !== "IHDR") throw new Error(`${path} is not a PNG file`);
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

export function collectGallery(goldenDir: string, storeSpecsPath: string): GalleryEntry[] {
  const specs = parseStoreSpecs(JSON.parse(readFileSync(storeSpecsPath, "utf8")));
  if (!existsSync(goldenDir)) throw new Error(`Golden references not found at ${goldenDir}`);
  return listBuiltInTemplatePacks(specs).map((pack) => {
    const lead = leadStoreSizeId(specs, pack.platform, pack.device);
    const target = listStoreTargets(specs, pack.platform, pack.device).find((candidate) => candidate.id === lead);
    if (!target) throw new Error(`No lead store size for ${pack.id}`);
    const source = join(goldenDir, pack.id, `${safeStoreSizePathToken(lead)}-ltr.png`);
    if (!existsSync(source)) throw new Error(`Missing golden reference ${source}; run pnpm golden:update or fix the pack catalog`);
    const image = pngSize(source);
    return {
      packId: pack.id,
      packName: pack.name,
      designId: pack.style,
      width: target.width,
      height: target.height,
      file: source,
      imageWidth: image.width,
      imageHeight: image.height,
    };
  });
}

export function renderGallery(entries: GalleryEntry[]): string {
  const designs = listBuiltInDesignPacks();
  const unknown = entries.find((entry) => !designs.some((design) => design.id === entry.designId));
  if (unknown) throw new Error(`Screen pack ${unknown.packId} uses unknown design pack ${unknown.designId}`);
  return designs.map((design) => {
    const items = entries.filter((entry) => entry.designId === design.id);
    if (items.length === 0) return "";
    const tiles = items.map((entry) => `
          <li class="tile">
            <img src="gallery/${entry.packId}.png" width="${entry.imageWidth}" height="${entry.imageHeight}" loading="lazy" decoding="async" alt="First screen of the ${escapeHtml(entry.packName)} screen pack">
            <p class="measure" aria-label="Exports at ${entry.width} by ${entry.height} pixels"><span>${entry.width} × ${entry.height}</span></p>
            <p class="tile-name">${escapeHtml(entry.packName)}</p>
          </li>`).join("");
    return `
      <section class="pack" aria-labelledby="pack-${design.id}">
        <div class="pack-intro">
          <h3 id="pack-${design.id}">${escapeHtml(design.name)}</h3>
          <p>${escapeHtml(design.description)}</p>
        </div>
        <ul class="tiles">${tiles}
        </ul>
      </section>`;
  }).join("");
}

export function buildSite(options: SiteBuildOptions = {}): { outDir: string; entries: GalleryEntry[] } {
  const siteDir = options.siteDir ?? join(repoRoot, "site");
  const goldenDir = options.goldenDir ?? join(repoRoot, "e2e/golden/linux");
  const storeSpecsPath = options.storeSpecsPath ?? join(repoRoot, "store-specs.json");
  const fontsDir = options.fontsDir ?? join(repoRoot, "packages/core/assets/fonts");
  const outDir = options.outDir ?? join(repoRoot, "dist/site");

  const template = readFileSync(join(siteDir, "index.html"), "utf8");
  if (template.split(GALLERY_MARKER).length !== 2) throw new Error(`site/index.html must contain ${GALLERY_MARKER} exactly once`);
  const entries = collectGallery(goldenDir, storeSpecsPath);

  rmSync(outDir, { recursive: true, force: true });
  cpSync(siteDir, outDir, { recursive: true });
  mkdirSync(join(outDir, "gallery"), { recursive: true });
  for (const entry of entries) copyFileSync(entry.file, join(outDir, "gallery", `${entry.packId}.png`));
  mkdirSync(join(outDir, "fonts"), { recursive: true });
  for (const font of FONT_FILES) copyFileSync(join(fontsDir, font), join(outDir, "fonts", font));
  writeFileSync(join(outDir, "index.html"), template.replace(GALLERY_MARKER, renderGallery(entries)));
  return { outDir, entries };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { outDir, entries } = buildSite();
  console.log(`Built ${outDir} with ${entries.length} gallery images.`);
}
