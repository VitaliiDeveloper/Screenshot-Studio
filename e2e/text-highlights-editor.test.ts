// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Highlighting selected words from the inline editor, the inspector's Highlights list, and undo.
import { describe, it, expect } from "vitest";
import type { Locator, Page } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { sampleProjectPath } from "./support/editor-session.js";
import { useSampleEditor } from "./support/sample-editor-test-fixtures.js";

const { editor, project, heroLayer } = useSampleEditor("text-highlights-e2e-");

type Headline = { x: number; y: number; width: number; height: number; content: string; fragments?: unknown };
const headline = () => heroLayer("headline") as unknown as Headline;

/** Writes the sample project with the headline changed, and its layout's screens in `direction`. */
function writeHeadline(patch: Record<string, unknown>, direction: "ltr" | "rtl" = "ltr") {
  const root = JSON.parse(readFileSync(sampleProjectPath, "utf8"));
  const screen = root.layouts[0].screens[0];
  Object.assign(screen.elements.find((element: { id: string }) => element.id === "headline"), patch);
  // Every screen of a locale in one layout shares a direction.
  for (const each of root.layouts[0].screens) each.direction = direction;
  writeFileSync(editor.projectFile, JSON.stringify(root));
}

/**
 * The characters of the inline editor's highlight overlay that do not sit on the same character of
 * the textarea beneath it. Each overlay character is hit-tested a quarter and three quarters across
 * (its centre is a tie between its two edges), first against the textarea, then against the overlay
 * itself, and both must give the same caret offset. Two identical layouts resolve a bidi run's
 * ambiguous edges the same way, so mixed-direction text is compared exactly. A drift of a quarter
 * character or more moves a sample past a character's middle and is reported. `shift` moves the
 * overlay by that many character widths for the second hit test, to show that the check fails.
 */
async function overlayMisses(textarea: Locator, shift = 0) {
  return textarea.evaluate((field: HTMLTextAreaElement, by: number) => {
    const mirror = document.querySelector<HTMLElement>('[data-testid="inline-text-highlights"]')!;
    const starts = new Map<Node, number>();
    const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
    let length = 0;
    while (walker.nextNode()) {
      starts.set(walker.currentNode, length);
      length += (walker.currentNode as Text).length;
    }
    const points: Array<{ index: number; x: number; y: number; width: number }> = [];
    for (const [node, start] of starts) {
      for (let at = 0; at < (node as Text).length; at += 1) {
        if ((node as Text).data[at] === "\u{200B}") continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const box = range.getBoundingClientRect();
        for (const across of [0.25, 0.75]) {
          points.push({ index: start + at, x: box.left + box.width * across, y: box.top + box.height / 2, width: box.width });
        }
      }
    }
    const inTextarea = points.map(({ x, y }) => {
      const hit = document.caretPositionFromPoint(x, y);
      return hit?.offsetNode === field ? hit.offset : null;
    });
    mirror.style.pointerEvents = "auto";
    mirror.style.translate = `${by * points[0]!.width}px 0`;
    const inOverlay = points.map(({ x, y }) => {
      const hit = document.caretPositionFromPoint(x, y);
      return hit && starts.has(hit.offsetNode) ? starts.get(hit.offsetNode)! + hit.offset : null;
    });
    mirror.style.pointerEvents = "";
    mirror.style.translate = "";
    return points.flatMap(({ index }, at) => (
      inTextarea[at] !== null && inTextarea[at] === inOverlay[at] ? [] : [{ index, textarea: inTextarea[at], overlay: inOverlay[at] }]
    ));
  }, shift);
}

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
  it("highlights words selected after typing, keeps both through Escape, and undoes them in two steps", async () => {
    const page = await openEditor();
    const toolbar = page.getByRole("toolbar", { name: "Selection actions" });
    const textarea = await editHeadline(page);
    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(7, 7));
    await textarea.pressSequentially(" now");
    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 5));
    await textarea.press("Shift+ArrowRight");
    await textarea.press("Shift+ArrowRight");
    await toolbar.waitFor({ state: "visible" });
    await toolbar.getByText("Color", { exact: true }).click();
    const picker = toolbar.getByLabel("Selected text color", { exact: true });
    await picker.fill("#ff0000");
    const highlighted = { content: "Ship it now", fragments: [{ start: 5, end: 7, color: "#ff0000" }] };
    await expect.poll(() => headline()).toMatchObject(highlighted);

    // The press on Color committed the typed text, so Escape afterwards discards nothing.
    await picker.press("Escape");
    await page.waitForTimeout(500);
    expect(headline()).toMatchObject(highlighted);

    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    const saved = () => [headline().content, headline().fragments];
    await undo.click();
    await expect.poll(saved).toEqual(["Ship it now", undefined]);
    await undo.click();
    await expect.poll(saved).toEqual(["Ship it", undefined]);
    await redo.click();
    await redo.click();
    await expect.poll(() => headline()).toMatchObject(highlighted);
  });

  it.each([
    { direction: "ltr" as const, size: undefined, content: "Ship it", fragment: [5, 7], typed: "Go ", plain: ["Ship ", "Go Ship "], words: "it" },
    // A Latin word in Hebrew copy is where paragraph direction changes the visual order. The Hebrew
    // falls back to a wider font, so a smaller size keeps the line inside the box.
    { direction: "rtl" as const, size: 90, content: "\u{5E9}\u{5DC}\u{5D5}\u{5DD} iPhone", fragment: [5, 11], typed: "\u{5D0}\u{5D6} ", plain: ["\u{5E9}\u{5DC}\u{5D5}\u{5DD} ", "\u{5D0}\u{5D6} \u{5E9}\u{5DC}\u{5D5}\u{5DD} "], words: "iPhone" },
  ])("paints highlights over the typed $direction text, character on character, until Escape discards the draft", async ({ direction, size, content, fragment, typed, plain, words }) => {
    const saved = { content, fragments: [{ start: fragment[0], end: fragment[1], color: "#FF5A5F" }] };
    writeHeadline(size ? { ...saved, size } : saved, direction);
    const page = await openEditor();
    const textarea = await editHeadline(page);
    const mirror = page.getByTestId("inline-text-highlights");
    await mirror.waitFor({ state: "visible" });
    const spans = () => mirror.locator("span").evaluateAll((nodes) => nodes.map((node) => [node.textContent, getComputedStyle(node).color]));
    expect(await spans()).toEqual([[plain[0], "rgb(255, 255, 255)"], [words, "rgb(255, 90, 95)"]]);
    expect(await textarea.evaluate((element) => getComputedStyle(element).color)).toBe("rgba(0, 0, 0, 0)");
    expect(await overlayMisses(textarea)).toEqual([]);
    // The check can fail: an overlay one character off is reported.
    expect((await overlayMisses(textarea, 1)).length).toBeGreaterThan(0);

    await textarea.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 0));
    await textarea.pressSequentially(typed);
    await expect.poll(spans).toEqual([[plain[1], "rgb(255, 255, 255)"], [words, "rgb(255, 90, 95)"]]);
    expect(await overlayMisses(textarea)).toEqual([]);

    await textarea.press("Escape");
    await textarea.waitFor({ state: "detached" });
    expect(await mirror.count()).toBe(0);
    expect(headline()).toMatchObject(saved);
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

  it("removes highlights from the inspector list, keeping focus in it, with undo and redo", async () => {
    const two = [{ start: 0, end: 4, color: "#00ff00" }, { start: 5, end: 7, color: "#FFD60A" }];
    writeHeadline({ fragments: two });
    const page = await openEditor();
    await page.getByRole("button", { name: "Hero headline", exact: true }).click();
    const list = page.getByRole("list", { name: "Highlights", exact: true });
    expect(await list.getByRole("listitem").count()).toBe(2);
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName);

    await list.getByRole("button", { name: 'Remove highlight "Ship", #00ff00', exact: true }).click();
    await expect.poll(() => headline().fragments).toEqual([two[1]]);
    await expect.poll(focused).toBe('Remove highlight "it", #FFD60A');
    await page.keyboard.press("Enter");
    await expect.poll(() => headline().fragments).toBeUndefined();
    expect(await list.count()).toBe(0);
    // The list is gone, so focus moves up to the Content field.
    expect(await page.evaluate(() => document.activeElement?.closest("label")?.firstElementChild?.textContent)).toBe("Content");

    const undo = page.getByRole("button", { name: "Undo", exact: true });
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    await undo.click();
    await expect.poll(() => headline().fragments).toEqual([two[1]]);
    await undo.click();
    await expect.poll(() => headline().fragments).toEqual(two);
    await redo.click();
    await expect.poll(() => headline().fragments).toEqual([two[1]]);
    await redo.click();
    await expect.poll(() => headline().fragments).toBeUndefined();
  });
});
