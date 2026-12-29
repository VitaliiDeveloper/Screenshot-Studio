// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { chromium } from "playwright";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { startWebServer } from "@screenshot-studio/cli/server";
import { startRenderHost } from "@screenshot-studio/cli/render-host-server";
import { inspectPng } from "@screenshot-studio/core/export";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { stripAlpha } from "./support/strip-alpha.js";
import {
  closeParityRenderHarness,
  startParityRenderHarness,
  type ParityRenderHarness,
} from "./support/parity-render-harness.js";

/**
 * Foundational render/export parity gate. Proves, on the hardest parity case (embedded custom
 * font), that:
 *   1. the pipeline yields a PNG at the exact store target size,
 *   2. with no alpha channel,
 *   3. the "UI export" (headed) and "CLI export" (headless) renders diff within tolerance, and
 *   4. the embedded font is provably live — the render differs from a fallback render.
 *
 * Both renders go through the SAME served /render route via Stage.toDataURL; the only variable
 * between (3)'s two images is headed-vs-headless — exactly the risk decision A does not remove
 * by construction (docs/architecture.md).
 */

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const fixtureRoot = resolve(repoRoot, "fixtures/sample");
const fixturePath = resolve(fixtureRoot, "app-store-screenshots.json");
const screenId = "hero";
const pixelRatio = 1; // The living sample is already authored at the 1206×2622 lead size.
const target = { width: 1206, height: 2622 };

// Tolerances are starting values, tuned once real diffs are observed.
const PER_PIXEL_THRESHOLD = 0.1;
const MAX_MISMATCH_FRACTION = 0.001; // 0.1% of pixels

let harness: ParityRenderHarness;

beforeAll(async () => {
  harness = await startParityRenderHarness(() => startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") }), () => chromium.launch());
}, 180_000);

afterAll(async () => {
  await closeParityRenderHarness(harness);
});

function decode(buf: Buffer): PNG {
  return PNG.sync.read(buf);
}

function countMismatch(a: Buffer, b: Buffer): { mismatch: number; total: number } {
  const pa = decode(a);
  const pb = decode(b);
  expect(pa.width).toBe(pb.width);
  expect(pa.height).toBe(pb.height);
  const diff = new PNG({ width: pa.width, height: pa.height });
  const mismatch = pixelmatch(pa.data, pb.data, diff.data, pa.width, pa.height, {
    threshold: PER_PIXEL_THRESHOLD,
    checkerboard: false,
  });
  return { mismatch, total: pa.width * pa.height };
}

afterEach(removeTempRoots);

describe("render/export parity", () => {
  it("headed and headless renders match at the exact target size with no alpha", async () => {
    const headedRaw = await harness.headed.renderScreenToPng({
      baseUrl: harness.server.url,
      projectPath: fixturePath,
      layoutId: "default",
      screenId,
      pixelRatio,
      timeoutMs: 60_000,
    });
    const headlessRaw = await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url,
      projectPath: fixturePath,
      layoutId: "default",
      screenId,
      pixelRatio,
    });

    const headed = stripAlpha(headedRaw);
    const headless = stripAlpha(headlessRaw);

    // (1) exact dimensions, (2) no alpha
    for (const png of [headed, headless]) {
      const info = inspectPng(png);
      expect(info.width).toBe(target.width);
      expect(info.height).toBe(target.height);
      expect(info.hasAlpha).toBe(false);
    }

    // (3) visual diff within tolerance
    const { mismatch, total } = countMismatch(headed, headless);
    const fraction = mismatch / total;
    // Surface the observed baseline; tolerances are provisional until seen.
    console.log(
      `[parity] headed vs headless mismatch: ${mismatch}/${total} = ${(fraction * 100).toFixed(4)}%`,
    );
    expect(fraction).toBeLessThan(MAX_MISMATCH_FRACTION);
  });

  it("proves the embedded font is live: render differs from a fallback render", async () => {
    if (!harness.interactive) throw new Error("Interactive browser is unavailable");
    const page = await harness.interactive.newPage();
    const query = new URLSearchParams({ project: fixturePath, screen: screenId });
    try {
      await page.goto(`${harness.server.url}/render?${query}`, { waitUntil: "load" });
      await page.waitForFunction(() => window.__stageReady === true || window.__renderError);
      expect(await page.evaluate(() => Array.from(document.fonts).some(
        (font) => font.family === "Pacifico" && font.weight === "400" && font.status === "loaded",
      ))).toBe(true);
    } finally {
      await page.close();
    }

    // Keep every non-font input identical so the raster difference cannot be caused by missing
    // neighbouring assets or by mutating the tracked fixture.
    const fallbackRoot = await makeTempRoot("parity-fallback-");
    cpSync(fixtureRoot, fallbackRoot, { recursive: true });
    const fallbackPath = resolve(fallbackRoot, "app-store-screenshots.json");
    const project = JSON.parse(readFileSync(fallbackPath, "utf8"));
    for (const el of project.layouts[0].screens[0].elements) {
      if (el.type === "text") el.fontFamily = "serif";
    }
    project.fonts = [];
    writeFileSync(fallbackPath, JSON.stringify(project));

    const custom = await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url,
      projectPath: fixturePath,
      layoutId: "default",
      screenId,
      pixelRatio,
    });
    const fallback = await harness.headless.renderScreenToPng({
      baseUrl: harness.server.url,
      projectPath: fallbackPath,
      layoutId: "default",
      screenId,
      pixelRatio,
    });

    const { mismatch } = countMismatch(stripAlpha(custom), stripAlpha(fallback));
    expect(mismatch).toBeGreaterThan(2000);
  });

  it.each(["Display", "Serif", "Condensed", "Rounded"])("renders Studio %s live and alike headed and headless, Cyrillic included", async (style) => {
    if (!harness.interactive) throw new Error("Interactive browser is unavailable");
    const root = await makeTempRoot("parity-display-");
    // Same fixture, built-in fonts only: nothing is registered, so only renderer-owned bytes can draw it.
    const variant = (name: string, font: { family: string; weight: number }) => {
      const project = JSON.parse(readFileSync(fixturePath, "utf8"));
      for (const el of project.layouts[0].screens[0].elements) {
        if (el.type !== "text") continue;
        el.fontFamily = font.family;
        el.weight = font.weight;
        el.content = el.id === "headline" ? "Ґанок · Zażółć" : "Швидко, надійно — Fast shipping";
      }
      project.fonts = [];
      const dir = resolve(root, name);
      cpSync(fixtureRoot, dir, { recursive: true });
      const path = resolve(dir, "app-store-screenshots.json");
      writeFileSync(path, JSON.stringify(project));
      return path;
    };
    const family = `Screenshot Studio ${style}`;
    const displayPath = variant("display", { family, weight: 800 });
    const sansPath = variant("sans", { family: "Screenshot Studio Sans", weight: 400 });

    const page = await harness.interactive.newPage();
    try {
      await page.goto(`${harness.server.url}/render?${new URLSearchParams({ project: displayPath, screen: screenId })}`, { waitUntil: "load" });
      await page.waitForFunction(() => window.__stageReady === true || window.__renderError);
      expect(await page.evaluate((name) => Array.from(document.fonts).some(
        (font) => font.family === name && font.weight === "800" && font.unicodeRange === "U+0-10FFFF" && font.status === "loaded",
      ), family)).toBe(true);
    } finally {
      await page.close();
    }

    const render = (renderer: ParityRenderHarness["headless"], projectPath: string) => renderer.renderScreenToPng({
      baseUrl: harness.server.url, projectPath, layoutId: "default", screenId, pixelRatio, timeoutMs: 60_000,
    }).then(stripAlpha);
    const headed = await render(harness.headed, displayPath);
    const headless = await render(harness.headless, displayPath);
    const sans = await render(harness.headless, sansPath);

    const { mismatch, total } = countMismatch(headed, headless);
    console.log(`[parity] Studio ${style} headed vs headless mismatch: ${mismatch}/${total} = ${(mismatch / total * 100).toFixed(4)}%`);
    expect(mismatch / total).toBeLessThan(MAX_MISMATCH_FRACTION);
    expect(countMismatch(headless, sans).mismatch).toBeGreaterThan(2000);
  });

  it("draws Studio Sans Latin Extended letters from bundled bytes, alike in editor and CLI export", async () => {
    if (!harness.interactive) throw new Error("Interactive browser is unavailable");
    const root = await makeTempRoot("parity-latin-ext-");
    cpSync(fixtureRoot, root, { recursive: true });
    const projectPath = resolve(root, "app-store-screenshots.json");
    const project = JSON.parse(readFileSync(projectPath, "utf8"));
    for (const el of project.layouts[0].screens[0].elements) {
      if (el.type !== "text") continue;
      el.fontFamily = "Screenshot Studio Sans";
      el.weight = 400;
      el.content = el.id === "headline" ? "Zażółć gęślą jaźń" : "Příliš žluťoučký kůň · Ağaç, Știință, Árvíztűrő";
    }
    project.fonts = [];
    writeFileSync(projectPath, JSON.stringify(project));

    // Every letter here is in the Latin Extended face's range, so the composite family must draw it
    // exactly as a face loaded straight from the bundled file does, and unlike the host's fallback.
    const page = await harness.interactive.newPage();
    try {
      await page.goto(`${harness.server.url}/render?${new URLSearchParams({ project: projectPath, screen: screenId })}`, { waitUntil: "load" });
      await page.waitForFunction(() => window.__stageReady === true || window.__renderError);
      const probe = await page.evaluate(async () => {
        const sample = "łżśęąćńźčřůőűğşțș";
        const face = new FontFace("Latin Extended Probe", 'url("/fonts/screenshot-studio-sans-latin-ext-regular-v1.woff2")');
        document.fonts.add(await face.load());
        await document.fonts.load('400 96px "Screenshot Studio Sans"', sample);
        const draw = (font: string) => {
          const canvas = document.createElement("canvas");
          canvas.width = 1400;
          canvas.height = 160;
          const context = canvas.getContext("2d")!;
          context.font = font;
          context.fillText(sample, 10, 120);
          return canvas.toDataURL();
        };
        return {
          composite: draw('400 96px "Screenshot Studio Sans"'),
          bundled: draw('400 96px "Latin Extended Probe"'),
          fallback: draw("400 96px sans-serif"),
        };
      });
      expect(probe.composite).toBe(probe.bundled);
      expect(probe.fallback).not.toBe(probe.bundled);
    } finally {
      await page.close();
    }

    const options = { projectPath, layoutId: "default", screenId, pixelRatio, timeoutMs: 60_000 };
    const headed = stripAlpha(await harness.headed.renderScreenToPng({ ...options, baseUrl: harness.server.url }));
    const headless = stripAlpha(await harness.headless.renderScreenToPng({ ...options, baseUrl: harness.server.url }));
    const cliHost = await startRenderHost();
    let cli: Buffer;
    try {
      cli = stripAlpha(await harness.headless.renderScreenToPng({ ...options, baseUrl: cliHost.url }));
    } finally {
      await cliHost.stop();
    }
    for (const png of [headed, headless, cli]) {
      expect(inspectPng(png)).toMatchObject({ width: target.width, height: target.height, hasAlpha: false });
    }
    const { mismatch, total } = countMismatch(headed, headless);
    console.log(`[parity] Latin Extended headed vs headless mismatch: ${mismatch}/${total} = ${(mismatch / total * 100).toFixed(4)}%`);
    expect(mismatch / total).toBeLessThan(MAX_MISMATCH_FRACTION);
    expect(cli.equals(headless)).toBe(true);
  });
});
