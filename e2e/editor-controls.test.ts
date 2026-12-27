// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Inspector colours, the position preview, the canvas toolbar, and asset picker errors.
import { describe, it, expect } from "vitest";
import type { Page } from "playwright";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sampleProjectPath } from "./support/editor-session.js";
import { useSampleEditor } from "./support/sample-editor-test-fixtures.js";

const { editor, project, heroLayer } = useSampleEditor("controls-e2e-");
const { openEditor } = editor;

describe("inspector colours", () => {
  const writeProject = (mutate: (root: { layouts: Array<{ screens: Array<{ elements: Array<Record<string, unknown>> }> }> }) => void) => {
    const root = JSON.parse(readFileSync(sampleProjectPath, "utf8"));
    mutate(root);
    writeFileSync(editor.projectFile, JSON.stringify(root));
  };

  it("shows short, translucent, and transparent colours truthfully without rewriting them", async () => {
    writeProject((root) => {
      const elements = root.layouts[0]!.screens[0]!.elements;
      elements.find((element) => element.id === "headline")!.color = "#abc";
      elements.find((element) => element.id === "hero-support")!.color = "#11223380";
    });
    const page = await openEditor({ width: 1440, height: 1000 });
    const text = page.getByRole("button", { name: "Hero support", exact: true });
    const color = page.getByLabel("Text color", { exact: true });

    await text.click();
    expect(await color.inputValue()).toBe("#112233");
    await page.waitForTimeout(800);
    expect(heroLayer("hero-support")!.color).toBe("#11223380");
    expect(heroLayer("headline")!.color).toBe("#abc");

    await color.fill("#ff0000");
    await expect.poll(() => heroLayer("hero-support")!.color).toBe("#ff000080");

    await page.getByRole("button", { name: "Hero headline", exact: true }).click();
    expect(await color.inputValue()).toBe("#aabbcc");
  });

  it("makes a fully transparent colour opaque when a colour is picked", async () => {
    writeProject((root) => {
      root.layouts[0]!.screens[0]!.elements.find((element) => element.id === "hero-support")!.color = "#00000000";
    });
    const page = await openEditor({ width: 1440, height: 1000 });
    await page.getByRole("button", { name: "Hero support", exact: true }).click();
    const color = page.getByLabel("Text color", { exact: true });
    await color.fill("#00ff00");
    await expect.poll(() => heroLayer("hero-support")!.color).toBe("#00ff00");
  });
});

describe("position preview", () => {
  it("maps the position preview pointer to the artboard it shows and clamps to it", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const layer = () => heroLayer("hero-support")!;
    await page.getByRole("button", { name: "Hero support", exact: true }).click();
    const preview = page.getByRole("button", { name: "Element position preview", exact: true });
    await preview.scrollIntoViewIfNeeded();
    const artboard = (await preview.locator("> span").boundingBox())!;
    const { width } = layer();
    // One preview pixel is about 24 artboard pixels here.
    const near = (actual: number, expected: number) => Math.abs(actual - expected) < 30;

    const y = artboard.y + artboard.height / 2;
    await page.mouse.move(artboard.x + artboard.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(artboard.x, y, { steps: 4 });
    await expect.poll(() => near(layer().x, -width / 2)).toBe(true);

    await page.mouse.move(artboard.x - 30, y, { steps: 2 });
    await page.waitForTimeout(200);
    expect(near(layer().x, -width / 2)).toBe(true);

    await page.mouse.move(artboard.x + artboard.width, y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => near(layer().x, 1206 - width / 2)).toBe(true);
  });
});

describe("canvas toolbar", () => {
  it("writes canvas toolbar edits to the screens Apply to names", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const colors = () => project().screens.flatMap((screen) => screen.elements).map((element) => element.color);
    await page.getByRole("button", { name: "Hero support", exact: true }).click();
    await page.getByRole("button", { name: "Apply to", exact: true }).click();
    await page.getByRole("option", { name: "All destinations" }).or(page.getByRole("menuitemradio", { name: "All destinations" })).click();
    await page.getByLabel("Selection color", { exact: true }).fill("#ff0000");
    await expect.poll(() => colors().filter((color) => color === "#ff0000").length).toBeGreaterThan(1);
  });
});

describe("asset picker errors", () => {
  const openPicker = async (page: Page) => {
    await page.getByRole("button", { name: "Shipments app", exact: true }).click();
    await page.getByRole("button", { name: "Replace screenshot", exact: true }).click();
    return page.getByRole("dialog", { name: /picker/ });
  };

  it("keeps the grid visible beside the error for one corrupt image", async () => {
    const corrupt = join(editor.dir, "assets", "corrupt.png");
    writeFileSync(corrupt, "not an image");
    try {
      const page = await openEditor({ width: 1440, height: 1000 });
      const dialog = await openPicker(page);
      const assets = dialog.getByRole("button", { name: /^Use / });
      await dialog.getByRole("button", { name: "Use assets/corrupt.png", exact: true }).click();
      await dialog.getByRole("alert").waitFor({ state: "visible" });
      expect(await assets.count()).toBeGreaterThan(1);
    } finally {
      rmSync(corrupt);
    }
  });

  it("does not sit on the scanning message after the listing fails", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await page.route("**/api/assets", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "listing failed" }) }));
    const dialog = await openPicker(page);
    await dialog.getByRole("alert").waitFor({ state: "visible" });
    expect(await dialog.getByText("Scanning project images…").count()).toBe(0);
  });
});
