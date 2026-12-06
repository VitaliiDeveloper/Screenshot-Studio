// SPDX-License-Identifier: Apache-2.0
// Highlighting selected words from the inline editor, the inspector's Highlights list, and undo.
import { describe, it, expect } from "vitest";
import type { Page } from "playwright";
import { useSampleEditor } from "./support/sample-editor-test-fixtures.js";

const { editor, project, heroLayer } = useSampleEditor("text-highlights-e2e-");

type Headline = { x: number; y: number; width: number; height: number; fragments?: unknown };
const headline = () => heroLayer("headline") as unknown as Headline;

async function openEditor() {
  const page = await editor.openEditor({ width: 1440, height: 1000 });
  // macOS Chromium shows its colour panel as an on-screen window even when headless, so a press on
  // the Color label must not open it; the test fills the colour input instead.
  await page.evaluate(() => document.addEventListener("click", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.type === "color") event.preventDefault();
  }, true));
  return page;
}

async function editHeadline(page: Page) {
  const viewport = page.getByTestId("canvas-viewport");
  await expect.poll(() => viewport.getAttribute("data-initial-reveal"), { timeout: 10_000 }).toBe("idle");
  const canvas = page.getByTestId("overview-artboards").locator('[data-artboard-screen-id="hero"] canvas').first();
  const box = (await canvas.boundingBox())!;
  const scale = box.width / (project().screens[0] as unknown as { artboard: { width: number } }).artboard.width;
  const { x, y, width, height } = headline();
  await page.mouse.dblclick(box.x + (x + width / 2) * scale, box.y + (y + height / 2) * scale);
  const textarea = page.getByLabel("Edit Hero headline", { exact: true });
  await textarea.waitFor({ state: "visible" });
  return textarea;
}

describe("text highlights in the editor", () => {
  it("highlights the words selected in the inline editor and keeps them visible while editing", async () => {
    const page = await openEditor();
    const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
    const textarea = await editHeadline(page);
    expect(await toolbar.count()).toBe(0);

    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(7, 7));
    await textarea.press("Shift+ArrowLeft");
    await textarea.press("Shift+ArrowLeft");
    await toolbar.waitFor({ state: "visible" });
    await toolbar.getByText("Color", { exact: true }).click();
    await toolbar.getByLabel("Selected text color", { exact: true }).fill("#ff0000");
    await expect.poll(() => headline().fragments).toEqual([{ start: 5, end: 7, color: "#ff0000" }]);

    const reopened = await editHeadline(page);
    const mirror = page.getByTestId("inline-text-highlights");
    await mirror.waitFor({ state: "visible" });
    expect(await mirror.textContent()).toBe("Ship it\u{200B}");
    expect(await mirror.locator("span").evaluateAll((spans) => spans.map((span) => [span.textContent, getComputedStyle(span).color])))
      .toEqual([["Ship ", "rgb(255, 255, 255)"], ["it", "rgb(255, 0, 0)"]]);
    expect(await reopened.evaluate((element) => getComputedStyle(element).color)).toBe("rgba(0, 0, 0, 0)");
    await reopened.press("Escape");
    await reopened.waitFor({ state: "detached" });
    expect(await mirror.count()).toBe(0);
  });

  it("keeps the selected words when Tab moves into the toolbar, and drops them on a new selection", async () => {
    const page = await openEditor();
    const textarea = await editHeadline(page);
    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 0));
    for (let step = 0; step < 4; step += 1) await textarea.press("Shift+ArrowRight");
    const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
    await toolbar.waitFor({ state: "visible" });
    await textarea.press("Tab");
    await toolbar.getByLabel("Selected text color", { exact: true }).fill("#0000ff");
    await expect.poll(() => headline().fragments).toEqual([{ start: 0, end: 4, color: "#0000ff" }]);

    await page.getByRole("button", { name: "Hero support", exact: true }).click();
    await page.getByRole("button", { name: "Hero headline", exact: true }).click();
    await toolbar.getByLabel("Selection color", { exact: true }).fill("#00ff00");
    await expect.poll(() => (heroLayer("headline") as { color?: string }).color).toBe("#00ff00");
    expect(headline().fragments).toEqual([{ start: 0, end: 4, color: "#0000ff" }]);
  });

  it("removes a highlight from the inspector list, with undo and redo", async () => {
    const page = await openEditor();
    const textarea = await editHeadline(page);
    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 0));
    await textarea.press("Shift+ArrowRight");
    await textarea.press("Shift+ArrowRight");
    await textarea.press("Shift+ArrowRight");
    await textarea.press("Shift+ArrowRight");
    const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
    await toolbar.getByText("Color", { exact: true }).click();
    await toolbar.getByLabel("Selected text color", { exact: true }).fill("#00ff00");
    await expect.poll(() => headline().fragments).toEqual([{ start: 0, end: 4, color: "#00ff00" }]);

    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    await undo.click();
    await expect.poll(() => headline().fragments).toBeUndefined();
    await redo.click();
    await expect.poll(() => headline().fragments).toEqual([{ start: 0, end: 4, color: "#00ff00" }]);

    const list = page.getByRole("list", { name: "Highlights", exact: true });
    expect(await list.getByRole("listitem").count()).toBe(1);
    await list.getByRole("button", { name: 'Remove highlight "Ship"', exact: true }).click();
    await expect.poll(() => headline().fragments).toBeUndefined();
    expect(await list.count()).toBe(0);

    await undo.click();
    await expect.poll(() => headline().fragments).toEqual([{ start: 0, end: 4, color: "#00ff00" }]);
    await list.waitFor({ state: "visible" });
    await redo.click();
    await expect.poll(() => headline().fragments).toBeUndefined();
  });
});
