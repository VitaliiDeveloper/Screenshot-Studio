// SPDX-License-Identifier: Apache-2.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Page } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { startWebServer } from "@screenshot-studio/cli/server";
import { parseProject } from "@screenshot-studio/core/model";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { collectLayoutIssues } from "@screenshot-studio/core/validation";
import { stripAlpha } from "./support/strip-alpha.js";
import {
  closeParityRenderHarness,
  launchHeadedChromium,
  startParityRenderHarness,
  type ParityRenderHarness,
} from "./support/parity-render-harness.js";

/**
 * Proves colour fragments stay on the single render path:
 * 1. The editor canvas matches the CLI render as closely as the same screen without fragments does.
 *    Shadowed text already differs slightly between the two hosts, so the twin sets the budget.
 * 2. A fragment in the base colour paints exactly the no-fragment pixels. This guards the per-line
 *    draw that mirrors `Konva.Text._sceneFunc` against Konva drift.
 * 3. Every pixel of a highlighted screen is either the no-fragment pixel or the all-highlight pixel,
 *    and highlight pixels are present.
 * 4. Headed and headless Chromium agree.
 * 5. The highlight lands on the fragment's own glyphs: the ink a render of the content cut at the
 *    fragment's end has, and a render cut at its start lacks.
 *
 * Each locale has four screens: `<locale>` with fragments, `-plain` without, `-all` in the highlight
 * colour throughout, and `-same` with fragments in the base colour.
 */
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const fixturePath = resolve(repoRoot, "fixtures/regressions/text-fragments/app-store-screenshots.json");
const target = { width: 660, height: 1434 };
const pixelRatio = 1;
const PER_PIXEL_THRESHOLD = 0.1;
const MAX_HOST_MISMATCH_FRACTION = 0.001;
const EDITOR_EXTRA_BUDGET_FRACTION = 0.0002;
const CHANNEL_TOLERANCE = 8;
const LOCALES = ["en", "ar", "he"] as const;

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
  await removeTempRoots();
  delete process.env.PROJECT_PATH;
});

const rendered = new Map<string, Buffer>();
async function cliPng(screenId: string, ratio = pixelRatio, projectPath = fixturePath): Promise<Buffer> {
  const key = `${projectPath}:${screenId}@${ratio}`;
  const cached = rendered.get(key);
  if (cached) return cached;
  const png = stripAlpha(await harness.headless.renderScreenToPng({
    baseUrl: harness.server.url, projectPath, layoutId: "default", screenId, pixelRatio: ratio,
  }));
  const { width, height } = PNG.sync.read(png);
  expect({ width, height }).toEqual({ width: target.width * ratio, height: target.height * ratio });
  rendered.set(key, png);
  return png;
}

const PLACEMENT_PINS = [
  { id: "ltr-wrap", locale: "en", direction: "ltr", align: "left", letterSpacing: 0,
    content: "Track your sleep and wake up refreshed every morning", fragment: "sleep and wake up" },
  { id: "ltr-spaced", locale: "en", direction: "ltr", align: "left", letterSpacing: 4,
    content: "Budget smarter and save more every month", fragment: "save more" },
  { id: "ar-phrase", locale: "ar", direction: "rtl", align: "right", letterSpacing: 0,
    content: "تتبع نومك واستيقظ منتعشًا كل صباح مع تطبيقنا", fragment: "نومك واستيقظ" },
  { id: "he-spaced", locale: "he", direction: "rtl", align: "right", letterSpacing: 4,
    content: "השווה את iPhone 15 Pro לדגמים אחרים בקלות", fragment: "iPhone 15 Pro" },
] as const;

let pinProjectPath: string | undefined;
/** Per pin: the highlighted layer, its plain twin, and plain twins cut at the fragment's start and end. */
async function placementPinProject(): Promise<string> {
  if (pinProjectPath) return pinProjectPath;
  const screens = PLACEMENT_PINS.flatMap((pin) => {
    const start = pin.content.indexOf(pin.fragment);
    const end = start + pin.fragment.length;
    const layer = (id: string, content: string, fragments?: unknown) => ({
      type: "text", id, x: 50, y: 160, width: 560, height: 900, rotation: 0, opacity: 1, locked: false, visible: true,
      content, fontFamily: "Screenshot Studio Display", size: 60, weight: 800, lineHeight: 1.1,
      letterSpacing: pin.letterSpacing, align: pin.align, verticalAlign: "top", color: "#FFFFFF",
      ...(fragments ? { fragments } : {}),
    });
    const screen = (suffix: string, content: string, fragments?: unknown) => ({
      id: `${pin.id}${suffix}`, name: `${pin.id}${suffix}`, platform: "apple", device: "iphone",
      locale: pin.locale, direction: pin.direction, artboard: target,
      background: { type: "solid", color: "#101828" }, elements: [layer(`${pin.id}${suffix}-text`, content, fragments)],
    });
    return [
      screen("", pin.content, [{ start, end, color: "#FFD60A" }]),
      screen("-plain", pin.content),
      screen("-start", pin.content.slice(0, start)),
      screen("-end", pin.content.slice(0, end)),
    ];
  });
  const root = await makeTempRoot("text-fragment-pins-");
  pinProjectPath = join(root, "app-store-screenshots.json");
  writeFileSync(pinProjectPath, JSON.stringify({ ...JSON.parse(readFileSync(fixturePath, "utf8")), layouts: [{
    id: "default", name: "Default", mode: "isolated", screens,
  }] }));
  return pinProjectPath;
}

/**
 * Coverage: share of the fragment's solid glyph pixels drawn in the highlight colour. Outside: share
 * of highlight pixels that are not the fragment's ink. Wrap drift: share of the end cut's ink the full
 * text lacks, which is near zero only when the cuts wrap like the original.
 */
function fragmentPlacement(highlighted: Buffer, plain: Buffer, cutAtStart: Buffer, cutAtEnd: Buffer) {
  const [c, p, s, e] = [highlighted, plain, cutAtStart, cutAtEnd].map((png) => PNG.sync.read(png).data);
  const inked = (d: Buffer, i: number) => Math.max(d[i]!, d[i + 1]!, d[i + 2]!) > 80;
  const solid = (d: Buffer, i: number) => Math.min(d[i]!, d[i + 1]!) > 200;
  const yellow = (d: Buffer, i: number) => d[i]! > 200 && d[i + 1]! > 170 && d[i + 2]! < 100;
  let fragmentInk = 0;
  let covered = 0;
  let highlight = 0;
  let outside = 0;
  let endInk = 0;
  let drift = 0;
  for (let i = 0; i < c!.length; i += 4) {
    if (inked(e!, i)) {
      endInk += 1;
      if (!inked(p!, i)) drift += 1;
    }
    if (solid(e!, i) && !inked(s!, i)) {
      fragmentInk += 1;
      if (yellow(c!, i)) covered += 1;
    }
    if (yellow(c!, i)) {
      highlight += 1;
      if (!inked(e!, i) || inked(s!, i)) outside += 1;
    }
  }
  return { coverage: covered / fragmentInk, outside: outside / highlight, wrapDrift: drift / endInk, highlight };
}

function mismatch(a: Buffer, b: Buffer): number {
  const pa = PNG.sync.read(a);
  const pb = PNG.sync.read(b);
  expect({ width: pa.width, height: pa.height }).toEqual({ width: pb.width, height: pb.height });
  const diff = new PNG({ width: pa.width, height: pa.height });
  return pixelmatch(pa.data, pb.data, diff.data, pa.width, pa.height, { threshold: PER_PIXEL_THRESHOLD, checkerboard: false });
}

/** Pixels where `highlighted` differs from the plain render, and of those, how many match neither twin. */
function compareToTwins(highlighted: Buffer, plain: Buffer, all: Buffer) {
  const [c, a, b] = [highlighted, plain, all].map((png) => PNG.sync.read(png).data);
  const near = (x: Buffer, y: Buffer, i: number) =>
    Math.abs(x[i]! - y[i]!) <= CHANNEL_TOLERANCE
    && Math.abs(x[i + 1]! - y[i + 1]!) <= CHANNEL_TOLERANCE
    && Math.abs(x[i + 2]! - y[i + 2]!) <= CHANNEL_TOLERANCE;
  let changed = 0;
  let neither = 0;
  let highlightPixels = 0;
  for (let i = 0; i < c!.length; i += 4) {
    if (!near(c!, a!, i)) changed += 1;
    if (!near(c!, a!, i) && !near(c!, b!, i)) neither += 1;
    if (c![i]! > 230 && c![i + 1]! > 190 && c![i + 2]! < 60) highlightPixels += 1;
  }
  return { changed, neither, highlightPixels };
}

async function settledEditorCanvasPng(page: Page, screenId: string): Promise<Buffer> {
  const canvas = page.locator(`[data-artboard-screen-id="${screenId}"] canvas`).first();
  await canvas.waitFor({ state: "attached" });
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => ({ width: node.width, height: node.height })), {
    timeout: 20_000,
  }).toEqual(target);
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

describe("text fragment parity", () => {
  it("keeps the fixture free of placements the Issues engine blocks", () => {
    expect(collectLayoutIssues(fixture, "default").filter((issue) => issue.kind === "fragment-placement")).toEqual([]);
  });

  it.each(LOCALES.flatMap((locale) => [1, 2].map((ratio) => [locale, ratio] as const)))(
    "paints a base-colour fragment exactly like no fragment (%s, pixel ratio %i)",
    async (locale, ratio) => {
      expect(mismatch(await cliPng(`${locale}-same`, ratio), await cliPng(`${locale}-plain`, ratio))).toBe(0);
    },
  );

  it.each(PLACEMENT_PINS)("draws the highlight over the fragment's own glyphs ($id)", async ({ id }) => {
    const project = await placementPinProject();
    const renders: Buffer[] = [];
    for (const suffix of ["", "-plain", "-start", "-end"]) renders.push(await cliPng(`${id}${suffix}`, pixelRatio, project));
    const placement = fragmentPlacement(renders[0]!, renders[1]!, renders[2]!, renders[3]!);
    console.log(`[text-fragments] placement ${id}: ${JSON.stringify(placement)}`);
    expect(placement.wrapDrift).toBeLessThan(0.01);
    expect(placement.highlight).toBeGreaterThan(500);
    expect(placement.coverage).toBeGreaterThan(0.97);
    expect(placement.outside).toBeLessThan(0.01);
  });

  it.each(LOCALES)("paints every pixel as either the plain or the all-highlight render (%s)", async (locale) => {
    const { changed, neither, highlightPixels } = compareToTwins(
      await cliPng(locale), await cliPng(`${locale}-plain`), await cliPng(`${locale}-all`),
    );
    console.log(`[text-fragments] ${locale}: changed=${changed} neither=${neither} highlight=${highlightPixels}`);
    expect(highlightPixels).toBeGreaterThan(500);
    expect(neither / changed).toBeLessThan(0.01);
  });

  it.each(LOCALES)("renders fragments identically in headed and headless Chromium (%s)", async (locale) => {
    const headed = stripAlpha(await harness.headed.renderScreenToPng({
      baseUrl: harness.server.url, projectPath: fixturePath, layoutId: "default", screenId: locale, pixelRatio,
      timeoutMs: 60_000,
    }));
    expect(mismatch(headed, await cliPng(locale)) / (target.width * target.height)).toBeLessThan(MAX_HOST_MISMATCH_FRACTION);
  });

  it("matches the real editor canvas to the CLI render within the no-fragment twin's difference", async () => {
    if (!harness.interactive) throw new Error("Interactive browser is unavailable");
    const page = await harness.interactive.newPage({ viewport: { width: 1800, height: 1800 }, reducedMotion: "reduce" });
    const fitZoom = () => page.getByLabel("Zoom controls").getByRole("button", { name: /%$/ }).click();
    try {
      // Next dev compiles routes on demand: the first CLI render after the editor compiles full-reloads
      // open editor tabs, which would reset the zoom set below. Warm that cycle in a throwaway tab.
      const warm = await harness.interactive.newPage();
      await warm.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
      await expect.poll(() => warm.getByTestId("canvas-viewport").getAttribute("data-initial-reveal"), { timeout: 20_000 })
        .toBe("idle");
      await cliPng("en");
      await warm.close();

      await page.goto(`${harness.server.url}/editor`, { waitUntil: "load" });
      await expect.poll(() => page.getByTestId("canvas-viewport").getAttribute("data-initial-reveal"), { timeout: 20_000 })
        .toBe("idle");
      await fitZoom();
      for (const locale of LOCALES) {
        if (locale !== "en") {
          // The editor shows one locale at a time, and switching it resets the zoom.
          await page.getByRole("button", { name: /^Active locale:/ }).click();
          await page.getByRole("menu", { name: "Project locales" })
            .getByRole("menuitemradio", { name: locale, exact: true })
            .click();
          await page.locator(`[data-artboard-screen-id="${locale}"]`).waitFor({ state: "visible" });
          await fitZoom();
        }
        const twin = mismatch(await settledEditorCanvasPng(page, `${locale}-plain`), await cliPng(`${locale}-plain`));
        const highlighted = mismatch(await settledEditorCanvasPng(page, locale), await cliPng(locale));
        console.log(`[text-fragments] editor vs CLI ${locale}: ${highlighted}px, no-fragment twin ${twin}px`);
        expect(highlighted).toBeLessThanOrEqual(twin + EDITOR_EXTRA_BUDGET_FRACTION * target.width * target.height);
      }
    } finally {
      await page.close();
    }
  }, 240_000);
});
