// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { startWebServer } from "@screenshot-studio/cli/server";
import { parseProject } from "@screenshot-studio/core/model";
import { stripAlpha } from "./support/strip-alpha.js";
import {
  closeParityRenderHarness,
  launchHeadedChromium,
  startParityRenderHarness,
  type ParityRenderHarness,
} from "./support/parity-render-harness.js";

/**
 * Proves the editor canvas draws shadowed text as the CLI render does, at pixel ratio 1 and 2.
 *
 * Canvas text takes font smoothing from the canvas element's computed style. The editor UI's
 * `antialiased` smoothing thinned glyph edges on its stage canvas, while the render host and the
 * offscreen export canvas draw with the default. Around shadowed text pixelmatch can no longer treat
 * those edges as anti-aliasing, so the gap only showed on shadowed layers. Only macOS rasterizes the
 * property, so the computed-style check is the guard on Linux.
 */
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const fixturePath = resolve(repoRoot, "fixtures/regressions/text-shadow-parity/app-store-screenshots.json");
const screenId = "shadow";
const target = { width: 660, height: 1434 };
const PER_PIXEL_THRESHOLD = 0.1;
// Matching smoothing leaves no pixelmatch difference; the macOS gap was 0.06% even at pixel ratio 2.
const MAX_EDITOR_MISMATCH_FRACTION = 0.0002;

const fixture = parseProject(JSON.parse(readFileSync(fixturePath, "utf8")));

let harness: ParityRenderHarness;

beforeAll(async () => {
  process.env.PROJECT_PATH = fixturePath;
  harness = await startParityRenderHarness(
    () => startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") }),
    () => launchHeadedChromium(),
  );
}, 180_000);

afterAll(async () => {
  await closeParityRenderHarness(harness);
  delete process.env.PROJECT_PATH;
});

async function cliPng(ratio: number): Promise<Buffer> {
  const png = stripAlpha(await harness.headless.renderScreenToPng({
    baseUrl: harness.server.url, projectPath: fixturePath, layoutId: "default", screenId, pixelRatio: ratio,
  }));
  const { width, height } = PNG.sync.read(png);
  expect({ width, height }).toEqual({ width: target.width * ratio, height: target.height * ratio });
  return png;
}

async function waitForEditor(page: Page): Promise<void> {
  await expect.poll(() => page.getByTestId("canvas-viewport").getAttribute("data-initial-reveal"), { timeout: 20_000 })
    .toBe("idle");
}

let warmed: Promise<void> | undefined;
/**
 * Next dev compiles routes on demand: the first CLI render after the editor compiles full-reloads
 * open editor tabs, which would reset the zoom set below. Warm that cycle once in a throwaway tab.
 */
function warmRoutes(): Promise<void> {
  warmed ??= (async () => {
    const warm = await harness.interactive!.newPage();
    try {
      await warm.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
      await waitForEditor(warm);
      await cliPng(1);
    } finally {
      await warm.close();
    }
  })();
  return warmed;
}

/** The editor at 100% zoom, so its stage canvas holds the artboard at the page's device pixel ratio. */
async function withEditor(ratio: number, use: (page: Page) => Promise<void>): Promise<void> {
  await warmRoutes();
  const context = await harness.interactive!.newContext({
    viewport: { width: 1800, height: 1800 }, deviceScaleFactor: ratio, reducedMotion: "reduce",
  });
  try {
    const page = await context.newPage();
    await page.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
    await waitForEditor(page);
    await page.getByLabel("Zoom controls").getByRole("button", { name: /%$/ }).click();
    await use(page);
  } finally {
    await context.close();
  }
}

function editorCanvas(page: Page) {
  return page.locator(`[data-artboard-screen-id="${screenId}"] canvas`).first();
}

async function settledEditorCanvasPng(page: Page, ratio: number): Promise<Buffer> {
  const canvas = editorCanvas(page);
  await canvas.waitFor({ state: "attached" });
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => ({ width: node.width, height: node.height })), {
    timeout: 20_000,
  }).toEqual({ width: target.width * ratio, height: target.height * ratio });
  await expect.poll(() => page.evaluate(() => document.fonts.status), { timeout: 20_000 }).toBe("loaded");
  // The canvas redraws once fonts land; two equal reads apart mean it has settled.
  let previous = "";
  await expect.poll(async () => {
    const current = await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL("image/png"));
    const settled = current === previous;
    previous = current;
    return settled;
  }, { timeout: 20_000, intervals: [500] }).toBe(true);
  return stripAlpha(Buffer.from(previous.slice(previous.indexOf(",") + 1), "base64"));
}

function mismatch(a: Buffer, b: Buffer): number {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  expect({ width: pa.width, height: pa.height }).toEqual({ width: pb.width, height: pb.height });
  return pixelmatch(pa.data, pb.data, null, pa.width, pa.height, { threshold: PER_PIXEL_THRESHOLD, checkerboard: false });
}

const fontSmoothing = (node: Element) => getComputedStyle(node).getPropertyValue("-webkit-font-smoothing");

describe("text shadow parity", () => {
  it("keeps one shadowed text layer in the fixture", () => {
    const [element, ...rest] = fixture.layouts[0]!.screens[0]!.elements;
    expect(rest).toEqual([]);
    expect(element).toMatchObject({ type: "text", shadow: { blur: 12 } });
  });

  it("gives the editor canvas the render host's font smoothing", async () => {
    const page = await harness.interactive!.newPage();
    let renderHost: string;
    try {
      const search = new URLSearchParams({ project: fixturePath, layout: "default", screen: screenId });
      await page.goto(`${harness.server.url}/render?${search}`, { waitUntil: "load" });
      await page.waitForFunction(() => window.__stageReady === true, null, { timeout: 20_000 });
      renderHost = await page.locator("canvas").first().evaluate(fontSmoothing);
    } finally {
      await page.close();
    }
    await withEditor(1, async (editor) => {
      const canvas = editorCanvas(editor);
      await canvas.waitFor({ state: "attached" });
      expect(await canvas.evaluate(fontSmoothing)).toBe(renderHost);
    });
  });

  it.each([1, 2])("matches the editor canvas to the CLI render at pixel ratio %i", async (ratio) => {
    await withEditor(ratio, async (page) => {
      const fraction = mismatch(await settledEditorCanvasPng(page, ratio), await cliPng(ratio))
        / (target.width * ratio * target.height * ratio);
      expect(fraction).toBeLessThan(MAX_EDITOR_MISMATCH_FRACTION);
    });
  }, 120_000);
});
