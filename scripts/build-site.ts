// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { copyFileSync, cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FONT_FILES = ["screenshot-studio-display-extrabold-v1.woff2", "OFL-Inter.txt"];
const README_IMAGES = ["cove", "folio", "paceway"].flatMap((name) => [`${name}.webp`, `${name}-mobile.webp`]);

export interface SiteBuildOptions {
  siteDir?: string;
  fontsDir?: string;
  readmeImagesDir?: string;
  outDir?: string;
}

export function buildSite(options: SiteBuildOptions = {}): { outDir: string } {
  const siteDir = options.siteDir ?? join(repoRoot, "site");
  const fontsDir = options.fontsDir ?? join(repoRoot, "packages/core/assets/fonts");
  const readmeImagesDir = options.readmeImagesDir ?? join(repoRoot, "docs/images/readme");
  const outDir = options.outDir ?? join(repoRoot, "dist/site");

  rmSync(outDir, { recursive: true, force: true });
  cpSync(siteDir, outDir, { recursive: true });
  mkdirSync(join(outDir, "fonts"), { recursive: true });
  for (const font of FONT_FILES) copyFileSync(join(fontsDir, font), join(outDir, "fonts", font));
  for (const image of README_IMAGES) copyFileSync(join(readmeImagesDir, image), join(outDir, "assets", image));
  return { outDir };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { outDir } = buildSite();
  console.log(`Built ${outDir}.`);
}
