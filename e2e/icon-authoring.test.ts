// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

let server: RunningServer;
let browser: Browser;
let directory: string;
let projectPath: string;

beforeAll(async () => {
  directory = await makeTempRoot("icon-authoring-");
  projectPath = join(directory, "app-store-screenshots.json");
  writeFileSync(projectPath, JSON.stringify({
    meta: { name: "Icon authoring", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [{
        id: "first", name: "First", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 300, height: 300 }, background: { type: "solid", color: "#FFFFFF" },
        elements: [],
      }],
    }],
  }));
  process.env.PROJECT_PATH = projectPath;
  server = await startWebServer(undefined, { storeSpecsPath: resolve(repoRoot, "store-specs.json") });
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.stop();
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

function elements() {
  return (JSON.parse(readFileSync(projectPath, "utf8")) as {
    layouts: Array<{ screens: Array<{ elements: Array<Record<string, unknown>> }> }>;
  }).layouts[0]!.screens[0]!.elements;
}

describe("icon authoring", () => {
  it("inserts a trusted icon, edits its literals, and reloads persisted state", async () => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${server.url}/editor`, { waitUntil: "load" });
    await page.getByRole("button", { name: "Add element" }).click();
    await page.getByRole("button", { name: "Icon", exact: true }).click();
    await expect.poll(() => elements().length).toBe(1);
    expect(elements()[0]).toMatchObject({
      type: "icon", icon: "star", color: "#3B82F6", strokeWidth: 2,
      x: 100, y: 100, width: 160, height: 160,
    });

    const inspector = page.locator("aside").filter({ has: page.getByRole("heading", { name: "Inspector" }) });
    await inspector.getByLabel("Icon", { exact: true }).click();
    await page.getByRole("menuitemradio", { name: "heart", exact: true }).click();
    await inspector.getByLabel("Color", { exact: true }).fill("#ff0066");
    await inspector.getByLabel("Color", { exact: true }).blur();
    await inspector.getByLabel("Stroke width", { exact: true }).fill("5");
    await inspector.getByLabel("Stroke width", { exact: true }).blur();
    await expect.poll(() => elements()[0]?.strokeWidth).toBe(5);
    expect(elements()[0]).toMatchObject({ icon: "heart", color: "#ff0066" });

    await page.reload({ waitUntil: "load" });
    await page.getByRole("heading", { name: "Add", exact: true }).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Layers panel", exact: true }).click();
    const layers = page.getByRole("list", { name: "Layers for First" });
    await layers.waitFor({ state: "visible" });
    await layers.getByRole("button", { name: "Icon", exact: true }).click();
    await expect.poll(() => inspector.getByLabel("Icon", { exact: true }).textContent()).toContain("heart");
    expect(elements()[0]).toMatchObject({ icon: "heart", color: "#ff0066", strokeWidth: 5 });
    await page.close();
  });
});
