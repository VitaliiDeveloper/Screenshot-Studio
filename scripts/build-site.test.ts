// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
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
  it("links to the guides and license from the deployed commit without changing pinned downloads", () => {
    const commitSha = "a".repeat(40);
    const { outDir } = buildSite({ outDir: join(temp(), "site"), commitSha });
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain(`/blob/${commitSha}/docs/agents.md#follow-the-paceway-demo`);
    expect(html).toContain(`/blob/${commitSha}/docs/install.md`);
    expect(html).toContain(`/blob/${commitSha}/LICENSE`);
    expect(html).not.toMatch(/\/blob\/(?:dev|main)\/docs\//u);
    expect(html).toMatch(/raw\.githubusercontent\.com\/VitaliiDeveloper\/Screenshot-Studio\/[a-f0-9]{40}\/examples\/paceway-draft\.zip/u);
  });

  it("copies the page with its images, the responsive agent examples, and the font, and links nothing from the site root", () => {
    const { outDir } = buildSite({ outDir: join(temp(), "site") });
    const html = readFileSync(join(outDir, "index.html"), "utf8");

    for (const asset of [
      "demo.mp4", "demo.webm", "demo.vtt", "demo-poster.webp",
      "set/en-01.webp", "set/ar-03.webp", "set/en-web.webp",
    ]) {
      expect(existsSync(join(outDir, "assets", asset))).toBe(true);
    }
    for (const project of ["cove", "folio", "paceway"]) {
      for (const suffix of [".webp", "-mobile.webp"]) {
        const image = `assets/${project}${suffix}`;
        expect(html).toContain(`"${image}"`);
        expect(existsSync(join(outDir, image))).toBe(true);
      }
    }
    expect(existsSync(join(outDir, "fonts/screenshot-studio-display-extrabold-v1.woff2"))).toBe(true);
    expect(html).toContain("/blob/main/docs/agents.md#follow-the-paceway-demo");
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/u);
  });
});
