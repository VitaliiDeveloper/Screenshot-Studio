// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { URL } from "node:url";
import process from "node:process";
import { pngSize } from "./check-export-sizes.mjs";

const sharp = createRequire(process.env.CLI_PREFIX
  ? join(process.env.CLI_PREFIX, "package.json")
  : new URL("../packages/cli/package.json", import.meta.url))("sharp");

async function samePixels(before, after) {
  if (before.equals(after)) return true;
  if (pngSize(before) !== pngSize(after)) return false;
  const beforePixels = await sharp(before).ensureAlpha().raw().toBuffer();
  const afterPixels = await sharp(after).ensureAlpha().raw().toBuffer();
  return beforePixels.equals(afterPixels);
}

const [baseDir, headDir, reportDir] = process.argv.slice(2);
if (!reportDir || process.argv.length !== 5) {
  throw new Error("Usage: node scripts/visual-review.mjs BASE_DIR HEAD_DIR REPORT_DIR");
}

async function collectImages(directory, prefix = "", images = new Map()) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const key = prefix + entry.name;
    if (entry.isDirectory()) await collectImages(path, key + "/", images);
    if (entry.isFile() && /\.png$/i.test(entry.name)) images.set(key, path);
  }
  return images;
}

function escapeText(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

async function preview(label, image, index) {
  if (!image) return `<figure><figcaption>${label} · Missing</figcaption></figure>`;
  const size = pngSize(image);
  const filename = `${index}-${label}.png`;
  await writeFile(join(reportDir, filename), image, { flag: "wx" });
  return `<figure><figcaption>${label} · ${size} · ${image.length} bytes</figcaption>
    <a href="${filename}"><img loading="lazy" src="${filename}" alt="${label} at full size"></a></figure>`;
}

const base = await collectImages(baseDir).catch((error) => {
  if (error.code !== "ENOENT" || error.path !== baseDir) throw error;
  return new Map();
});
const head = await collectImages(headDir);
await mkdir(reportDir);
const counts = { Changed: 0, Added: 0, Removed: 0 };
const sections = [];
for (const key of [...new Set([...base.keys(), ...head.keys()])].sort()) {
  const before = base.has(key) ? await readFile(base.get(key)) : null;
  const after = head.has(key) ? await readFile(head.get(key)) : null;
  if (before && after && await samePixels(before, after)) continue;
  const status = !before ? "Added" : !after ? "Removed" : "Changed";
  counts[status]++;
  sections.push(`<section><h2>${status} · ${escapeText(key)}</h2><div>
    ${await preview("Before", before, sections.length)}
    ${await preview("After", after, sections.length)}
  </div></section>`);
}

const summary = Object.entries(counts).map(([label, count]) => `${label} ${count}`).join(" · ");
await writeFile(join(reportDir, "index.html"), `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Screenshot review</title>
<style>
body { max-width: 1100px; margin: auto; padding: 2rem; font: 1rem system-ui; color: #14213d }
section { border-top: 1px solid #ccd4df; margin-top: 2rem; overflow-wrap: anywhere }
h2 { font-size: 1.1rem }
div { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem }
figure { margin: 0 }
img { width: 100%; max-height: 75vh; object-fit: contain; margin-top: 1rem }
</style>
<h1>Screenshot review</h1>
<p>${summary}</p>
${base.size ? "" : "<p>No baseline PNGs available.</p>"}
${sections.join("\n") || (head.size ? "<p>No PNG changes.</p>" : "<p>No PNGs exported.</p>")}
</html>\n`, { flag: "wx" });
