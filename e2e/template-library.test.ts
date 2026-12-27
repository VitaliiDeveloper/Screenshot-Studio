// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sample = resolve(repoRoot, "fixtures/sample/app-store-screenshots.json");
const sampleAssets = resolve(repoRoot, "fixtures/sample/assets");

let server: RunningServer;
let browser: Browser;
let dir: string;
let projectFile: string;
let initialScreenCount: number;

beforeAll(async () => {
  dir = await makeTempRoot("template-library-e2e-");
  projectFile = join(dir, "app-store-screenshots.json");
  const project = JSON.parse(readFileSync(sample, "utf8"));
  project.layouts[0].screens[0] = {
    ...project.layouts[0].screens[0],
    name: "Computer target",
    platform: "apple",
    device: "macos",
    artboard: { width: 2880, height: 1800 },
    elements: [],
  };
  initialScreenCount = project.layouts[0].screens.length;
  writeFileSync(projectFile, JSON.stringify(project));
  cpSync(sampleAssets, join(dir, "assets"), { recursive: true });
  cpSync(join(dir, "assets/demo-logistics-app.png"), join(dir, "assets/template-only.png"));
  mkdirSync(join(dir, "templates"));
  writeFileSync(join(dir, "templates/promo-card.json"), JSON.stringify({
    id: "promo-card",
    name: "Promo card",
    description: "Reusable headline and accent layout",
    platform: "apple",
    device: "macos",
    artboard: { width: 660, height: 1434 },
    background: { type: "solid", color: "#0F172A" },
    elements: [
      { id: "template-shot", type: "screenshot", x: 80, y: 380, width: 500, height: 900, rotation: 0, opacity: 1, locked: false, visible: true, assetUrl: "assets/template-only.png", fit: "cover", cornerRadius: 40 },
      { id: "template-title", type: "text", role: "heading", x: 60, y: 120, width: 540, height: 160, rotation: 0, opacity: 1, locked: false, visible: true, content: "Promo", fontFamily: "Pacifico", size: 64, weight: 400, lineHeight: 1.2, letterSpacing: 0, align: "center", color: "#FFFFFF" },
      { id: "template-accent", type: "shape", role: "accent", x: 60, y: 320, width: 540, height: 30, rotation: 0, opacity: 1, locked: false, visible: true, kind: "rect", fill: "#38BDF8", radius: 15 },
    ],
  }));
  writeFileSync(join(dir, "templates/windows-desktop.json"), JSON.stringify({
    id: "windows-desktop",
    name: "Windows desktop",
    description: "Incompatible project-local template from another destination.",
    platform: "windows",
    device: "desktop",
    artboard: { width: 1920, height: 1080 },
    background: { type: "solid", color: "#0F172A" },
    elements: [],
  }));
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

function project() {
  return JSON.parse(readFileSync(projectFile, "utf8"));
}

describe("template library UI", () => {
  it("creates, selects, persists, and reloads a template screen", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.waitForSelector("canvas");

    const templatesButton = page.getByRole("button", { name: /Screen templates/ });
    await templatesButton.click();
    const templateDialog = page.getByRole("dialog", { name: "Screen template library" });
    await templateDialog.waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await templateDialog.waitFor({ state: "hidden" });
    expect(await templatesButton.evaluate((node) => document.activeElement === node)).toBe(true);
    await templatesButton.click();
    const builtInRow = page.getByTestId("template-card-macos-starter");
    await builtInRow.waitFor({ state: "visible" });
    expect(await builtInRow.textContent()).toContain("App Store · macOS");
    expect(await page.getByTestId("template-card-tvos-starter").count()).toBe(0);
    expect(await page.getByTestId("template-card-visionos-starter").count()).toBe(0);
    expect(await page.getByTestId("template-card-wear-os-starter").count()).toBe(0);

    // The output filter starts on the active family; widening it reveals styled packs with shipped previews.
    await templateDialog.getByRole("button", { name: /^Output filter/ }).click();
    await page.getByRole("menuitemradio", { name: "All outputs", exact: true }).click();
    const search = templateDialog.getByRole("searchbox", { name: "Search templates" });
    await search.fill("poster");
    const posterCard = page.getByTestId("template-card-poster-iphone-hero");
    await posterCard.waitFor({ state: "visible" });
    expect(await builtInRow.count()).toBe(0);
    await expect.poll(() => posterCard.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(300);
    await templateDialog.getByRole("button", { name: /^Orientation filter/ }).click();
    await page.getByRole("menuitemradio", { name: "Landscape", exact: true }).click();
    expect(await posterCard.count()).toBe(0);
    await page.getByRole("menuitemradio", { name: "Landscape", exact: true }).waitFor({ state: "hidden" });
    await templateDialog.getByRole("button", { name: /^Orientation filter/ }).click();
    await page.getByRole("menuitemradio", { name: "Any orientation", exact: true }).click();
    const sourceGroup = page.getByRole("group", { name: "Template source", exact: true });
    await sourceGroup.getByRole("button", { name: "Project", exact: true }).click();
    await templateDialog.getByText("No matching templates", { exact: true }).waitFor();
    expect(await templateDialog.getByRole("button", { name: /^Style filter/ }).count()).toBe(0);
    await sourceGroup.getByRole("button", { name: "Built-in", exact: true }).click();
    await posterCard.waitFor({ state: "visible" });
    await search.fill("macos");
    await builtInRow.click();
    await expect.poll(() => project().layouts[0].screens.length).toBe(initialScreenCount + 1);
    expect(project().layouts[0].screens.find((screen: { id: string }) => (
      screen.id === "macos-starter"
    ))).toMatchObject({
      name: "macOS",
      platform: "apple",
      device: "macos",
    });
    // A successful create closes the library; reopen it for the project-template source.
    await templateDialog.waitFor({ state: "hidden" });
    await templatesButton.click();
    await page.getByRole("group", { name: "Template source", exact: true })
      .getByRole("button", { name: "Project", exact: true }).click();
    const row = page.getByTestId("template-card-promo-card");
    await row.waitFor({ state: "visible" });
    expect(await page.getByTestId("template-card-windows-desktop").count()).toBe(0);
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => { releaseCreate = resolve; });
    await page.route("**/api/templates", async (route) => {
      if (route.request().method() === "POST") await createGate;
      await route.continue();
    });
    await row.click();
    const closeButton = page.getByRole("button", { name: "Close screen template library", exact: true });
    const templateAssetLoaded = page.waitForResponse((response) =>
      response.url().includes("/api/asset?") && decodeURIComponent(response.url()).includes("assets/template-only.png"),
    );
    try {
      await page.locator('[data-testid="template-card-promo-card"][aria-busy="true"]').waitFor();
      expect(await row.textContent()).toContain("Creating…");
      expect(await closeButton.isDisabled()).toBe(true);
      await page.getByRole("dialog", { name: "Screen template library" }).locator("..").click({ position: { x: 4, y: 4 } });
      expect(await page.getByRole("dialog", { name: "Screen template library" }).isVisible()).toBe(true);
    } finally {
      releaseCreate();
    }

    expect((await templateAssetLoaded).ok()).toBe(true);

    await expect.poll(() => project().layouts[0].screens.length).toBe(initialScreenCount + 2);
    const created = project().layouts[0].screens.find((screen: { id: string }) => (
      screen.id === "promo-card"
    ));
    expect(created).toMatchObject({ id: "promo-card", name: "Promo card", locale: "en" });
    expect(created.elements.map((element: { id: string }) => element.id))
      .not.toContain("template-title");

    await templateDialog.waitFor({ state: "hidden" });
    const layersPanel = page.getByRole("button", { name: "Layers panel", exact: true });
    if (await layersPanel.getAttribute("aria-pressed") !== "true") await layersPanel.click();
    const screenButton = page.getByRole("button", { name: /Promo card · macOS/ });
    await screenButton.waitFor({ state: "visible" });
    expect(await screenButton.getAttribute("aria-current")).toBe("true");

    await page.reload({ waitUntil: "load" });
    await page.waitForSelector("canvas");
    expect(await page.getByRole("button", { name: /Promo card · macOS/ }).count()).toBe(1);
    await page.close();
  });
});
