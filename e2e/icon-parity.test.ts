// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { SCHEMA_VERSION } from "@screenshot-studio/core/model";
import { startWebServer } from "@screenshot-studio/cli/server";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { stripAlpha } from "./support/strip-alpha.js";
import {
  closeParityRenderHarness,
  startParityRenderHarness,
  type ParityRenderHarness,
} from "./support/parity-render-harness.js";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

let harness: ParityRenderHarness;
let directory: string;
let projectPath: string;

const icon = (
  id: string,
  iconId: "check" | "heart" | "sparkles" | "star",
  x: number,
  y: number,
  width: number,
  color: string,
) => ({
  id, type: "icon", x, y, width, height: width, rotation: 0,
  opacity: 1, locked: false, visible: true,
  icon: iconId, color, strokeWidth: 8,
});

beforeAll(async () => {
  directory = await makeTempRoot("icon-parity-");
  projectPath = join(directory, "app-store-screenshots.json");
  writeFileSync(projectPath, JSON.stringify({
    meta: { name: "Icon parity", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "connected", screens: [
      {
        id: "first", name: "First", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 200, height: 200 }, background: { type: "solid", color: "#FFFFFF" },
        elements: [
          icon("check", "check", 20, 20, 96, "#FF0000"),
          {
            id: "icon-group", type: "group", x: 160, y: 100, width: 80, height: 80,
            rotation: 0, opacity: 1, locked: false, visible: true,
            children: [icon("group-check", "check", 0, 0, 80, "#FF00FF")],
          },
        ],
      },
      {
        id: "second", name: "Second", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 200, height: 200 }, background: { type: "solid", color: "#00FF00" },
        elements: [icon("heart", "heart", 20, 20, 96, "#0000FF")],
      },
    ] }],
  }));
  process.env.PROJECT_PATH = projectPath;
  harness = await startParityRenderHarness(
    () => startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") }),
    () => chromium.launch(),
  );
}, 180_000);

afterAll(async () => {
  await closeParityRenderHarness(harness);
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

function rgb(png: PNG, x: number, y: number): [number, number, number] {
  const offset = (y * png.width + x) * 4;
  return [png.data[offset]!, png.data[offset + 1]!, png.data[offset + 2]!];
}

describe("trusted icon parity", () => {
  it("matches headed/headless exact crops and carries a grouped vector across owners", async () => {
    expect(JSON.parse(readFileSync(projectPath, "utf8")).meta.schemaVersion).toBe(SCHEMA_VERSION);
    const firstBytes = stripAlpha(await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url, projectPath, layoutId: "default", screenId: "first", pixelRatio: 1,
    }));
    const secondBytes = stripAlpha(await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url, projectPath, layoutId: "default", screenId: "second", pixelRatio: 1,
    }));
    const headedSecond = stripAlpha(await harness.headed.renderScreenToPng({
      baseUrl: harness.server.url, projectPath, layoutId: "default", screenId: "second", pixelRatio: 1,
      timeoutMs: 60_000,
    }));
    const first = PNG.sync.read(firstBytes);
    const second = PNG.sync.read(secondBytes);
    const headed = PNG.sync.read(headedSecond);
    expect({ width: first.width, height: first.height }).toEqual({ width: 200, height: 200 });
    expect(rgb(first, 58, 92)[0]).toBeGreaterThan(200);
    expect(rgb(second, 68, 104)[2]).toBeGreaterThan(200);
    expect(rgb(first, 192, 160)).toEqual([255, 0, 255]);
    expect(rgb(second, 10, 140)).toEqual([255, 0, 255]);
    const diff = new PNG({ width: second.width, height: second.height });
    expect(pixelmatch(second.data, headed.data, diff.data, second.width, second.height, { threshold: 0.1, checkerboard: false }))
      .toBe(0);

    const page = await harness.interactive!.newPage({ viewport: { width: 1200, height: 700 } });
    await page.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
    const canvas = page.getByTestId("connected-artboards").locator("canvas").first();
    await canvas.waitFor({ state: "visible" });
    const samples = await canvas.evaluate((node: HTMLCanvasElement) => {
      const context = node.getContext("2d")!;
      const sample = (x: number, y: number) => Array.from(context.getImageData(
        Math.round(x * node.width / 400),
        Math.round(y * node.height / 200),
        1,
        1,
      ).data.slice(0, 3));
      return {
        check: sample(58, 92),
        heart: sample(268, 104),
        groupedFirst: sample(192, 160),
        groupedSecond: sample(210, 140),
      };
    });
    expect(samples.check[0]).toBeGreaterThan(200);
    expect(samples.heart[2]).toBeGreaterThan(200);
    expect(samples.groupedFirst).toEqual([255, 0, 255]);
    expect(samples.groupedSecond).toEqual([255, 0, 255]);
    await page.close();
  });

  it("draws the editor stroke at the exported artboard width when zoomed", async () => {
    const page = await harness.interactive!.newPage({ viewport: { width: 1200, height: 700 } });
    await page.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
    const canvas = page.getByTestId("connected-artboards").locator("canvas").first();
    await canvas.waitFor({ state: "visible" });
    const zoomControls = page.getByLabel("Zoom controls");
    const zoomValue = zoomControls.getByRole("button").nth(1);
    await zoomValue.click();
    await expect.poll(() => zoomValue.textContent()).toBe("100%");
    for (const value of ["90%", "80%", "70%", "60%", "50%"]) {
      await zoomControls.getByRole("button", { name: "Zoom out" }).click();
      await expect.poll(() => zoomValue.textContent()).toBe(value);
    }
    await page.waitForTimeout(250);
    const edited = await canvas.evaluate((node: HTMLCanvasElement) => {
      const scale = node.width / 400;
      const size = Math.round(115 * scale);
      const { data } = node.getContext("2d")!.getImageData(Math.round(10 * scale), Math.round(10 * scale), size, size);
      let ink = 0;
      for (let i = 1; i < data.length; i += 4) ink += (255 - data[i]!) / 255;
      return ink / (scale * scale);
    });
    await page.close();

    const exported = PNG.sync.read(stripAlpha(await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url, projectPath, layoutId: "default", screenId: "first", pixelRatio: 1,
    })));
    let exportedInk = 0;
    for (let y = 10; y < 125; y += 1) {
      for (let x = 10; x < 125; x += 1) exportedInk += (255 - rgb(exported, x, y)[1]) / 255;
    }
    expect(edited / exportedInk).toBeGreaterThan(0.9);
    expect(edited / exportedInk).toBeLessThan(1.1);
  });
});
