// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { chromium, type Browser, type Page } from "playwright";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

/**
 * Slice 1 behavioral gate: the interactive editor mutates an element and the change round-trips
 * through the store and the API route to the on-disk JSON. Runs against a temp copy so the
 * committed fixture is never modified. PROJECT_PATH points the /api/project route at that copy.
 */
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sample = resolve(repoRoot, "fixtures/sample/app-store-screenshots.json");
const sampleAssets = resolve(repoRoot, "fixtures/sample/assets");

let server: RunningServer;
let browser: Browser;
let dir: string;
let projectFile: string;

beforeAll(async () => {
  dir = await makeTempRoot("editor-e2e-");
  projectFile = join(dir, "app-store-screenshots.json");
  const fixture = JSON.parse(readFileSync(sample, "utf8"));
  fixture.layouts[0].screens[0].elements.push({
    id: "contain-shot",
    type: "screenshot",
    x: 10,
    y: 1180,
    width: 200,
    height: 100,
    rotation: 0,
    opacity: 1,
    locked: false,
    visible: true,
    name: "Contain preview",
    assetUrl: "assets/demo-logistics-app.png",
    fit: "contain",
    cornerRadius: 12,
  });
  writeFileSync(projectFile, JSON.stringify(fixture));
  cpSync(sampleAssets, join(dir, "assets"), { recursive: true });
  process.env.PROJECT_PATH = projectFile;
  server = await startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") });
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.stop();
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

interface Geom {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  locked?: boolean;
  content?: string;
}

interface PersistedScreen {
  id: string;
  artboard: { width: number; height: number };
  elements: Geom[];
}

function project(): { screens: PersistedScreen[] } {
  return JSON.parse(readFileSync(projectFile, "utf8"));
}

function heroScreen(): PersistedScreen {
  return project().layouts[0].screens.find((screen) => screen.id === "hero")!;
}

function element(id: string): Geom {
  return heroScreen().elements.find((candidate) => candidate.id === id)!;
}

const headline = () => element("headline");

async function activeHeroCanvas(page: Page) {
  const viewport = page.getByTestId("canvas-viewport");
  await expect.poll(
    () => viewport.getAttribute("data-initial-reveal"),
    { timeout: 10_000 },
  ).toBe("idle");
  const canvas = page.getByTestId("overview-artboards")
    .locator('[data-artboard-screen-id="hero"] canvas')
    .first();
  await canvas.waitFor({ state: "visible" });
  return canvas;
}

describe("editor round-trip", () => {
  it("dragging an element persists its new position to disk", async () => {
    const start = headline();
    // The viewport fits the active artboard automatically between the contextual shelf
    // and inspector, so derive the live stage scale instead of assuming a 1:1 canvas.
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    // Match the project's proven readiness pattern (render-driver.ts): "load", not "networkidle"
    // — next dev's HMR channel keeps the network busy and makes "networkidle" flaky.
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    const canvas = await activeHeroCanvas(page);
    const box = (await canvas.boundingBox())!;

    // Coords are computed, not guessed: Konva receives document coordinates while the canvas is
    // visually scaled by the workspace viewport.
    const scale = box.width / heroScreen().artboard.width;
    const cx = box.x + (start.x + start.width / 2) * scale;
    const cy = box.y + (start.y + start.height / 2) * scale;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    // Keep the headline in its original vertical band so later text-edit checks are not covered
    // by the separate support layer.
    await page.mouse.move(cx + 40, cy, { steps: 5 });
    await page.mouse.up();

    // Wait for the PUT to land, then assert the on-disk x changed.
    await expect.poll(() => headline().x, { timeout: 10_000 }).not.toBe(start.x);
    await page.close();
  });

  it("selects a device frame when its rendered child is clicked on canvas", async () => {
    const deviceFrame = element("hero-device");
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });

    const overview = page.getByTestId("overview-artboards");
    await expect.poll(() => overview.locator("[data-artboard-screen-id]").count())
      .toBe(project().layouts[0].screens.length);
    await page.getByRole("list", { name: "Layers for Hero" }).waitFor({ state: "visible" });
    const canvas = await activeHeroCanvas(page);
    const box = (await canvas.boundingBox())!;
    const scale = box.width / heroScreen().artboard.width;

    await page.mouse.click(
      box.x + (deviceFrame.x + deviceFrame.width / 2) * scale,
      box.y + (deviceFrame.y + deviceFrame.height / 2) * scale,
    );

    const inspector = page.locator("aside").filter({
      has: page.getByRole("heading", { name: "Inspector", exact: true }),
    });
    await expect.poll(
      () => inspector.getByRole("heading", { name: "Device frame", exact: true }).count(),
      { timeout: 5_000 },
    ).toBe(1);
    await page.close();
  });

  it("positions inline text editing over the selected text and supports cancel/commit", async () => {
    const start = headline();
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    const canvas = await activeHeroCanvas(page);
    const box = (await canvas.boundingBox())!;
    const scale = box.width / heroScreen().artboard.width;
    const x = box.x + (start.x + start.width / 2) * scale;
    const y = box.y + (start.y + start.height / 2) * scale;

    await page.mouse.dblclick(x, y);
    const editor = page.getByLabel("Edit Hero headline", { exact: true });
    await editor.waitFor({ state: "visible" });
    const editBox = (await editor.boundingBox())!;
    expect(Math.abs(editBox.x - (box.x + start.x * scale))).toBeLessThan(2);
    expect(Math.abs(editBox.y - (box.y + start.y * scale))).toBeLessThan(2);
    expect(Math.abs(editBox.width - start.width * scale)).toBeLessThan(2);

    await editor.fill("Cancelled copy");
    await editor.press("Escape");
    await editor.waitFor({ state: "detached" });
    await page.waitForTimeout(50); // allow Konva's scene + hit canvases to redraw the restored text
    expect(headline().content).toBe(start.content);

    const secondBox = (await canvas.boundingBox())!;
    const secondScale = secondBox.width / heroScreen().artboard.width;
    await page.mouse.dblclick(
      secondBox.x + (start.x + start.width / 2) * secondScale,
      secondBox.y + (start.y + start.height / 2) * secondScale,
    );
    const reopened = page.getByLabel("Edit Hero headline", { exact: true });
    await reopened.fill("Ship it now");
    await reopened.press("Control+Enter");
    await expect.poll(() => headline().content, { timeout: 10_000 }).toBe("Ship it now");
    await page.close();
  });

  it("keeps locked layers selectable but blocks canvas transform and text editing", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    const layer = page.getByRole("button", { name: "Hero headline", exact: true });
    await layer.click();
    await page.getByRole("button", { name: "More actions for Hero headline", exact: true }).click();
    await page.getByRole("menuitem", { name: "Lock layer", exact: true }).click();
    await expect.poll(() => headline().locked).toBe(true);

    const start = headline();
    const canvas = await activeHeroCanvas(page);
    const box = (await canvas.boundingBox())!;
    const scale = box.width / heroScreen().artboard.width;
    const centerX = box.x + (start.x + start.width / 2) * scale;
    const centerY = box.y + (start.y + start.height / 2) * scale;
    await page.mouse.dblclick(centerX, centerY);
    expect(await page.getByLabel("Edit Hero headline", { exact: true }).count()).toBe(0);

    const handleX = box.x + (start.x + start.width) * scale;
    const handleY = box.y + (start.y + start.height) * scale;
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX + 30, handleY + 20, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(headline()).toMatchObject({
      x: start.x,
      y: start.y,
      width: start.width,
      height: start.height,
    });

    await page.getByRole("button", { name: "More actions for Hero headline", exact: true }).click();
    await page.getByRole("menuitem", { name: "Unlock layer", exact: true }).click();
    await expect.poll(() => headline().locked).toBe(false);
    await page.close();
  });

  it("drags contain-mode screenshots by their logical box without changing its size", async () => {
    const start = element("contain-shot");
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    const canvas = await activeHeroCanvas(page);
    const box = (await canvas.boundingBox())!;
    const scale = box.width / heroScreen().artboard.width;
    // The source is portrait inside a wide box; x+10 lands in the transparent letterbox area.
    const x = box.x + (start.x + 10) * scale;
    const y = box.y + (start.y + start.height / 2) * scale;
    await page.mouse.move(x, y);
    await page.mouse.down();
    // Use a substantial move: this test proves the transparent logical box starts a drag, while
    // the dedicated snapping E2E owns the exact final alignment coordinate.
    await page.mouse.move(x + 290 * scale, y + 15 * scale, { steps: 8 });
    await page.mouse.up();

    await expect.poll(() => Math.abs(element("contain-shot").x - start.x), { timeout: 10_000 }).toBeGreaterThan(100);
    expect(element("contain-shot")).toMatchObject({ width: start.width, height: start.height });
    expect(Math.abs(element("contain-shot").y - start.y)).toBeGreaterThan(5);
    await page.close();
  });

  it("shows an external write without a restart and never saves over it", async () => {
    const renameHero = (name: string) => {
      const persisted = JSON.parse(readFileSync(projectFile, "utf8"));
      persisted.layouts[0].screens.find((screen: { id: string }) => screen.id === "hero").name = name;
      writeFileSync(projectFile, JSON.stringify(persisted, null, 2));
    };
    const page = await browser.newPage({ viewport: { width: 1400, height: 1600 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    const canvas = await activeHeroCanvas(page);

    renameHero("Agent Hero");
    await page.getByText("Agent Hero", { exact: true }).first().waitFor({ timeout: 10_000 });

    // Hold back change detection so the editor saves on top of a write it has not seen yet.
    const blockProbe = (route: import("playwright").Route) =>
      route.request().headers()["if-none-match"] ? route.abort() : route.continue();
    await page.route("**/api/project", blockProbe);
    renameHero("Second agent pass");
    const start = headline();
    const box = (await canvas.boundingBox())!;
    const scale = box.width / heroScreen().artboard.width;
    const cx = box.x + (start.x + start.width / 2) * scale;
    const cy = box.y + (start.y + start.height / 2) * scale;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 30, cy, { steps: 5 });
    await page.mouse.up();
    await page.getByText(/Save failed/).first().waitFor({ timeout: 10_000 });
    await page.unroute("**/api/project", blockProbe);

    const conflict = page.getByRole("alert").filter({ hasText: "This project changed outside the editor." });
    await conflict.waitFor({ timeout: 10_000 });
    expect(heroScreen().name).toBe("Second agent pass");
    expect(headline().x).toBe(start.x);

    await conflict.getByRole("button", { name: "Load latest version" }).click();
    await page.getByText("Second agent pass", { exact: true }).first().waitFor({ timeout: 10_000 });
    await conflict.waitFor({ state: "detached" });
    expect(heroScreen().name).toBe("Second agent pass");
    await page.close();
  });
});
