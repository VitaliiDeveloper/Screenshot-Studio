// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSite } from "./build-site.ts";

const temps: string[] = [];

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "build-site-"));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("site build", () => {
  it("copies the page with its images, the README image, and the font, and links nothing from the site root", () => {
    const { outDir } = buildSite({ outDir: join(temp(), "site") });
    const html = readFileSync(join(outDir, "index.html"), "utf8");

    for (const asset of [
      "demo.mp4", "demo.webm", "demo.vtt", "demo-poster.webp",
      "set/en-01.webp", "set/ar-03.webp", "set/en-web.webp", "agent-make-it-sell.png",
    ]) {
      expect(existsSync(join(outDir, "assets", asset))).toBe(true);
    }
    expect(existsSync(join(outDir, "fonts/screenshot-studio-display-extrabold-v1.woff2"))).toBe(true);
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/u);
  });
});
