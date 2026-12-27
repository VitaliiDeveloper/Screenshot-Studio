// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PNG } from "pngjs";
import { makeTempRoot, removeTempRoots } from "../packages/core/src/test-support/index.js";
import { hasMaterialMonotonicGrowth, median, validateOutputs } from "./export-soak.mjs";

describe("export soak metrics", () => {
  it("calculates odd and even medians", () => {
    expect(median([4, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("flags only material consistently increasing RSS samples", () => {
    expect(hasMaterialMonotonicGrowth([100, 105, 110, 116, 121])).toBe(true);
    expect(hasMaterialMonotonicGrowth([100, 121, 106, 119, 122])).toBe(false);
    expect(hasMaterialMonotonicGrowth([100, 102, 104, 106, 110])).toBe(false);
  });
});

afterEach(removeTempRoots);

describe("export soak output validation", () => {
  it("accepts mixed dimensions but rejects incorrect sizes and transparent pixels", async () => {
    const root = await makeTempRoot("export-soak-");
    const zip = new JSZip();
    for (const [name, width, height] of [["phone.png", 2, 4], ["desktop.png", 4, 2]] as const) {
      const png = new PNG({ width, height });
      png.data.fill(255);
      const bytes = PNG.sync.write(png);
      zip.file(name, bytes);
      await writeFile(join(root, name), bytes);
    }
    await writeFile(join(root, "app-store-screenshots-bundle.zip"), await zip.generateAsync({ type: "nodebuffer" }));
    const sizes = new Map([["phone.png", "2x4"], ["desktop.png", "4x2"]]);
    await expect(validateOutputs(root, sizes)).resolves.toMatchObject({
      "phone.png": expect.any(String), "desktop.png": expect.any(String),
    });
    const swapped = new Map([["phone.png", "4x2"], ["desktop.png", "2x4"]]);
    await expect(validateOutputs(root, swapped)).rejects.toThrow(/desktop.png has 4x2, expected 2x4/);
    await expect(validateOutputs(root, new Map([["phone.png", "2x4"], ["other.png", "4x2"]])))
      .rejects.toThrow(/Unexpected exported PNG/);
    const transparent = new PNG({ width: 2, height: 4 });
    transparent.data.fill(0);
    await writeFile(join(root, "phone.png"), PNG.sync.write(transparent));
    await expect(validateOutputs(root, sizes)).rejects.toThrow(/contains alpha/);
  });
});
