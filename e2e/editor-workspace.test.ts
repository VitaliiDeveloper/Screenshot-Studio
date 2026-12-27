// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Workspace shell: resource loading, the Layers panel, and compact panel layout.
import { describe, it, expect } from "vitest";
import { showInspector, useWorkspaceEditor } from "./support/editor-workspace-test-fixtures.js";

const { editor, project } = useWorkspaceEditor();
const { openEditor } = editor;

describe("editor workspace", () => {
  it("surfaces store-spec failures and recovers through the visible workspace retry", async () => {
    const page = await editor.newPage({ width: 1440, height: 1000 });
    let attempts = 0;
    await page.route("**/api/store-specs", async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ apple: { iphone: [{ id: "broken-target" }] } }),
        });
        return;
      }
      if (attempts === 2) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "store specs temporarily unavailable" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto(`${editor.url}/editor`, { waitUntil: "load" });
    const retryButton = page.getByRole("button", { name: "Retry workspace resources" });
    await retryButton.waitFor({ state: "visible" });
    const alert = page.getByRole("alert").filter({ has: retryButton });
    expect(await alert.textContent()).toMatch(/width|invalid|expected/i);
    // Keys pressed before the workspace exists must not act once it loads.
    await page.keyboard.press("Control+e");
    await page.keyboard.press("Control+k");
    await page.keyboard.press("o");
    await retryButton.click();
    await expect.poll(() => alert.textContent()).toContain("store specs temporarily unavailable");
    expect(await alert.textContent()).toContain("store specs temporarily unavailable");
    await retryButton.click();
    await page.waitForSelector("canvas");
    await alert.waitFor({ state: "hidden" });
    expect(attempts).toBe(3);
    expect(await page.getByRole("dialog", { name: "Export" }).or(page.getByRole("combobox")).count()).toBe(0);
    expect(await page.getByRole("button", { name: "Overview", exact: true }).getAttribute("aria-pressed")).toBe("true");
  });

  it("shows only the active screen's layers and updates them when screen selection changes", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    const currentProject = project();
    const firstScreen = currentProject.screens[0]!;
    const secondScreen = currentProject.screens[1]!;

    const structureToggle = page.getByRole("button", { name: "Layers panel", exact: true });
    if ((await structureToggle.getAttribute("aria-pressed")) !== "true") {
      await structureToggle.click();
    }
    const firstLayers = page.getByRole("list", { name: `Layers for ${firstScreen.name}` });
    await firstLayers.waitFor({ state: "visible" });
    await expect.poll(() => firstLayers.getByRole("listitem").count()).toBe(firstScreen.elements.length);

    await page.getByRole("button", { name: `${secondScreen.name} · iPhone`, exact: true }).click();
    const secondLayers = page.getByRole("list", { name: `Layers for ${secondScreen.name}` });
    await secondLayers.waitFor({ state: "visible" });
    await expect.poll(() => secondLayers.getByRole("listitem").count()).toBe(secondScreen.elements.length);
    expect(await page.getByRole("button", { name: `Show ${firstScreen.name} layers` }).count()).toBe(0);
  });

  it("keeps compact Structure free of output navigation and keeps sizes in the sizes bar", async () => {
    const page = await openEditor({ width: 720, height: 900 });

    const structure = page.getByRole("button", { name: "Layers panel", exact: true });
    const inspectorPanel = page.locator('[data-editor-side-panel="right"]');
    await expect.poll(() => structure.getAttribute("aria-pressed")).toBe("false");
    await structure.click();
    await expect.poll(() => structure.getAttribute("aria-pressed")).toBe("true");
    expect(await inspectorPanel.getAttribute("data-state")).toBe("closed");

    expect(await page.getByRole("button", { name: /Open Store Outputs for/ }).count()).toBe(0);
    await showInspector(page);
    await expect.poll(() => structure.getAttribute("aria-pressed")).toBe("false");
    await expect.poll(() => inspectorPanel.getAttribute("data-state")).toBe("open");

    const sizesBar = page.getByRole("region", { name: "Sizes", exact: true });
    for (const name of ["Add size", "Remove size…"]) {
      const box = await sizesBar.getByRole("button", { name, exact: true }).boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(720);
    }
    await expect.poll(() => page.getByRole("group", { name: "Screen structure behavior", exact: true }).count()).toBe(1);
    expect(await page.getByRole("heading", { name: "Destinations", exact: true }).count()).toBe(0);
  });

  it("keeps canvas controls inside the available compact workspace", async () => {
    const page = await openEditor({ width: 1440, height: 900 });

    expect(await page.getByRole("button", { name: "Inspect", exact: true }).getAttribute("aria-pressed")).toBe("true");
    expect(await page.getByRole("button", { name: "Layers panel", exact: true }).getAttribute("aria-pressed")).toBe("true");
    await page.setViewportSize({ width: 720, height: 900 });
    const inspectorPanel = page.locator('[data-editor-side-panel="right"]');
    await expect.poll(() => inspectorPanel.getAttribute("data-state")).toBe("closed");
    await expect.poll(() => page.getByRole("button", { name: "Layers panel", exact: true }).getAttribute("aria-pressed")).toBe("false");

    const viewportBox = await page.getByTestId("canvas-viewport").boundingBox();
    const controlsBox = await page.getByLabel("Zoom controls").boundingBox();
    expect(viewportBox).not.toBeNull();
    expect(controlsBox).not.toBeNull();
    expect(controlsBox!.x).toBeGreaterThanOrEqual(viewportBox!.x);
    expect(controlsBox!.x + controlsBox!.width).toBeLessThanOrEqual(viewportBox!.x + viewportBox!.width);

    await page.getByRole("button", { name: "Layers panel", exact: true }).click();
    expect(await inspectorPanel.getAttribute("data-state")).toBe("closed");
    const layers = page.getByRole("list", { name: /^Layers for / });
    await layers.waitFor({ state: "visible" });
    // The panel slides in over 200 ms, so wait for its final box.
    await expect.poll(async () => {
      const box = await layers.boundingBox();
      return box !== null && box.x >= 0 && box.x + box.width <= 720;
    }).toBe(true);

    await showInspector(page);
    expect(await page.getByRole("button", { name: "Layers panel", exact: true }).getAttribute("aria-pressed")).toBe("false");
    const shiftedControls = await page.getByLabel("Zoom controls").boundingBox();
    expect(shiftedControls).not.toBeNull();
    expect(shiftedControls!.x).toBeGreaterThanOrEqual(viewportBox!.x);
    expect(shiftedControls!.x + shiftedControls!.width).toBeLessThanOrEqual(viewportBox!.x + viewportBox!.width - 288);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.locator('[data-editor-side-panel="right"]').getAttribute("data-state"))
      .toBe("closed");
    await page.getByRole("button", { name: "Layers panel", exact: true }).click();
    expect(await page.getByLabel("Zoom controls").count()).toBe(0);
    const phonePanel = await page.getByRole("heading", { name: "Layers", exact: true }).locator("..")
      .locator("xpath=ancestor::aside").boundingBox();
    expect(phonePanel).not.toBeNull();
    expect(phonePanel!.x + phonePanel!.width).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "Layers panel", exact: true }).click();
    expect(await page.getByLabel("Zoom controls").count()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
