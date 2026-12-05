// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStoreSpecs } from "../packages/core/src/export/index.ts";
import { listBuiltInTemplatePacks } from "../packages/core/src/templates/index.ts";
import { buildSite } from "./build-site.ts";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const goldenDir = join(repoRoot, "e2e/golden/linux");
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
  it("puts one golden reference per built-in screen pack into the page", () => {
    const outDir = join(temp(), "site");
    const { entries } = buildSite({ outDir });
    const specs = parseStoreSpecs(JSON.parse(readFileSync(join(repoRoot, "store-specs.json"), "utf8")));
    const packIds = listBuiltInTemplatePacks(specs).map((pack) => pack.id);
    expect(entries.map((entry) => entry.packId)).toEqual(packIds);

    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).not.toContain("<!-- gallery -->");
    for (const id of packIds) {
      expect(existsSync(join(outDir, "gallery", `${id}.png`))).toBe(true);
      expect(html).toContain(`src="gallery/${id}.png"`);
    }
    expect(html).toContain("1206 × 2622");
    expect(existsSync(join(outDir, "fonts/screenshot-studio-display-extrabold-v1.woff2"))).toBe(true);
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/u);
  });

  it("fails when a pack has no golden reference", () => {
    const root = temp();
    const partial = join(root, "golden");
    cpSync(goldenDir, partial, { recursive: true });
    rmSync(join(partial, "aurora-iphone"), { recursive: true });
    expect(() => buildSite({ goldenDir: partial, outDir: join(root, "site") })).toThrow(/aurora-iphone/u);
  });
});
