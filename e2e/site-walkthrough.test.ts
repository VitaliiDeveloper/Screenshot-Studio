// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect, it } from "vitest";

it("starts the Codex chapter at its cue when the static host ignores Range requests", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("https://studio.test/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (!/^\/(index\.html|site\.js|assets\/demo\.(mp4|webm|vtt))$/.test(path)) {
        return route.abort();
      }
      return route.fulfill({ status: 200, path: fileURLToPath(new URL(`../site${path}`, import.meta.url)) });
    });
    await page.goto("https://studio.test/index.html");
    const video = page.locator("video");
    await page.getByRole("link", { name: /Watch with sound/ }).click();
    await page.waitForFunction(() => document.querySelector("video")!.currentTime > 0, null, { timeout: 5000 });
    await page.getByRole("button", { name: "Close walkthrough" }).click();
    await page.waitForFunction(() => document.querySelector("video")!.paused, null, { timeout: 5000 });
    await page.evaluate(() => {
      const element = document.querySelector("video")!;
      element.addEventListener("playing", () => {
        element.dataset.start = String(element.currentTime);
      }, { once: true });
    });
    await page.getByRole("link", { name: /Install and use the Codex skill/ }).click();
    await page.waitForSelector("video[data-start]", { timeout: 5000 });
    const start = Number(await video.getAttribute("data-start"));
    expect(start).toBeGreaterThanOrEqual(20.4);
    expect(start).toBeLessThan(21.4);
    await page.waitForSelector(".step-copy:has-text('Codex')", { timeout: 2000 });
  } finally {
    await browser.close();
  }
});
