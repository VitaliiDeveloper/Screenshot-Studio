// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Canvas views: Overview fit, Focus transitions, adding from the canvas, patterns, zoom, and pan.
import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { blurToBody } from "./support/editor-session.js";
import { useWorkspaceEditor } from "./support/editor-workspace-test-fixtures.js";

const { editor, project } = useWorkspaceEditor();
const { openEditor } = editor;

describe("editor workspace", () => {
  it("fits the complete three-screen overview and preserves Space activation on controls", async () => {
    const page = await openEditor({ width: 1800, height: 1000 });

    const fit = page.getByRole("button", { name: "Fit", exact: true });
    await fit.click();
    const viewportBox = (await page.getByTestId("canvas-viewport").boundingBox())!;
    const artboards = page.getByTestId("overview-artboards").locator("[data-screen-id]");
    await expect.poll(() => artboards.count()).toBe(3);
    const previewItems = page.getByTestId("artboard-preview-item");
    expect(await previewItems.count()).toBe(3);
    for (let index = 0; index < 3; index += 1) {
      const box = (await artboards.nth(index).boundingBox())!;
      const item = previewItems.nth(index);
      const titleBox = (await item.getByTestId("artboard-preview-label").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(viewportBox.x + 68);
      expect(box.x + box.width).toBeLessThanOrEqual(viewportBox.x + viewportBox.width - 68);
      expect(titleBox.y + titleBox.height).toBeLessThanOrEqual(box.y);
    }
    expect(await page.getByTestId("artboard-preview-caption").count()).toBe(0);

    const secondScreen = project().screens[1]!;
    const inactiveArtboard = page.getByRole("button", { name: `Edit ${secondScreen.name}`, exact: true });
    await inactiveArtboard.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.getByRole("button", {
      name: `${secondScreen.name} · iPhone`,
      exact: true,
    }).getAttribute("aria-current")).toBe("true");

    const focus = page.getByRole("button", { name: "Focus", exact: true });
    await focus.focus();
    await page.keyboard.press("Space");
    await expect.poll(() => focus.getAttribute("aria-pressed")).toBe("true");
    const focusItem = page.getByTestId("focus-artboard").getByTestId("artboard-preview-item")
      .filter({ has: page.getByText(secondScreen.name, { exact: true }) });
    const focusCaption = focusItem.getByTestId("artboard-preview-caption");
    await expect.poll(() => focusCaption.count()).toBe(1);
    const focusArtboard = (await focusItem.locator("[data-screen-id]").boundingBox())!;
    expect((await focusCaption.boundingBox())!.y).toBeGreaterThanOrEqual(focusArtboard.y + focusArtboard.height);
    const overview = page.getByRole("button", { name: "Overview", exact: true });
    await overview.focus();
    await page.keyboard.press("Space");
    await expect.poll(() => overview.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a fitted isolated output frame locked to its artwork width", async () => {
    const baseline = JSON.parse(readFileSync(editor.projectFile, "utf8")) as {
      layouts: Array<{ screens: unknown[] }>;
    };
    baseline.layouts[0]!.screens = baseline.layouts[0]!.screens.slice(0, 1);
    writeFileSync(editor.projectFile, `${JSON.stringify(baseline, null, 2)}\n`);

    const page = await openEditor({ width: 903, height: 998 });
    await page.getByRole("button", { name: "Fit", exact: true }).click();

    const geometry = await page.getByRole("region", {
      name: "App Store · iPhone output",
      exact: true,
    }).evaluate((family) => {
      const artwork = family.querySelector<HTMLElement>('[data-testid="artboard-preview-item"]');
      return {
        familyWidth: family.getBoundingClientRect().width,
        artworkWidth: artwork?.getBoundingClientRect().width ?? 0,
      };
    });

    expect(Math.abs(geometry.familyWidth - geometry.artworkWidth)).toBeLessThan(1);
  });

  it("transitions between fitted Focus and Overview without a stale zoom frame", async () => {
    const page = await openEditor({ width: 651, height: 998 });

    const viewport = page.getByTestId("canvas-viewport");
    await expect.poll(async () => {
      const state = await viewport.getAttribute("data-initial-reveal");
      return state === "running" || state === "idle";
    }).toBe(true);
    const revealCleanupMinimumOpacity = viewport.evaluate(async (element) => {
      const content = element.querySelector<HTMLElement>('[data-testid="overview-artboards"]');
      if (!content) return 0;
      if (element.getAttribute("data-initial-reveal") === "idle") {
        return Number.parseFloat(getComputedStyle(content).opacity);
      }
      let reachedFinalOpacity = false;
      let minimumOpacity = 1;
      let settledFrames = 0;
      while (settledFrames < 2) {
        await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()));
        const opacity = Number.parseFloat(getComputedStyle(content).opacity);
        if (opacity >= 0.99) reachedFinalOpacity = true;
        if (reachedFinalOpacity) minimumOpacity = Math.min(minimumOpacity, opacity);
        settledFrames = element.getAttribute("data-initial-reveal") === "idle"
          ? settledFrames + 1
          : 0;
      }
      return minimumOpacity;
    });
    await expect.poll(() => viewport.getAttribute("data-initial-reveal")).toBe("idle");
    expect(await revealCleanupMinimumOpacity).toBeGreaterThanOrEqual(0.99);
    const expectSettledView = async (expectedView: "focus" | "overview") => {
      await expect.poll(() => viewport.getAttribute("data-view")).toBe(expectedView);
      await expect.poll(() => viewport.getAttribute("data-fitted-view")).toBe(expectedView);
      await expect.poll(() => viewport.getAttribute("data-view-transition")).toBe("idle");
    };

    await page.getByRole("button", { name: "Focus", exact: true }).click();
    await expect.poll(() => viewport.getAttribute("data-view-transition")).toBe("running");
    expect(await viewport.getAttribute("data-fitted-view")).toBe("focus");
    await expect.poll(() => viewport.evaluate((element) => {
      const content = element.querySelector('[data-testid="focus-artboard"]');
      return content?.getAnimations()[0]?.effect?.getTiming().duration ?? null;
    })).toBe(320);
    await expectSettledView("focus");

    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.getByRole("button", { name: "Focus", exact: true }).click();
    await expectSettledView("focus");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    expect(await viewport.getAttribute("data-view-transition")).toBe("idle");
    await expectSettledView("overview");
  });

  it("dissolves Focus screen switches over the outgoing screen and interrupts instead of queueing", async () => {
    const page = await openEditor({ width: 1200, height: 998 });
    const viewport = page.getByTestId("canvas-viewport");
    await expect.poll(() => viewport.getAttribute("data-initial-reveal")).toBe("idle");
    await page.getByRole("button", { name: "Focus", exact: true }).click();
    await expect.poll(() => viewport.getAttribute("data-view-transition")).toBe("idle");

    const [first, second] = project().screens;
    const screenButton = (screen: typeof first) => page.getByRole("button", {
      name: `${screen!.name} · iPhone`,
      exact: true,
    });
    const artboardStack = () => page.getByTestId("focus-artboard").evaluate((content) => ({
      artboards: [...content.querySelectorAll("[data-artboard-screen-id]")].map((node) => node.getAttribute("data-artboard-screen-id")),
      animations: content.getAnimations({ subtree: true }).length,
    }));

    // Both switches run inside one frame-paced evaluation so the 500 ms window cannot be missed.
    const switches = await page.evaluate(async ([next, previous]) => {
      // Rows swap elements when they become active, so resolve each button at click time.
      const click = (label: string) => [...document.querySelectorAll("button")]
        .find((button) => button.getAttribute("aria-label") === label)!.click();
      const read = () => {
        const content = document.querySelector('[data-testid="focus-artboard"]')!;
        return {
          transition: document.querySelector('[data-testid="canvas-viewport"]')!.getAttribute("data-view-transition"),
          artboards: [...content.querySelectorAll("[data-artboard-screen-id]")].map((node) => ({
            id: node.getAttribute("data-artboard-screen-id"),
            outgoing: node.hasAttribute("inert"),
            // Labels sit on the bare canvas, so the outgoing title must not show under the new one.
            titleVisible: getComputedStyle(node.querySelector('[data-testid="artboard-preview-label"]')!).visibility === "visible",
            fades: node.getAnimations().map((animation) => ({
              duration: animation.effect?.getTiming().duration,
              from: (animation.effect as KeyframeEffect).getKeyframes()[0]?.opacity,
            })),
          })),
          layerLists: document.getAnimations()
            .map((animation) => (animation.effect as KeyframeEffect | null)?.getKeyframes()[0]?.height)
            .filter((height) => height !== undefined)
            .map((height) => (height === "0px" ? "opening" : "closing"))
            .sort(),
        };
      };
      const frame = () => new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()));
      click(next);
      await frame();
      const forward = read();
      click(previous);
      await frame();
      return { forward, backward: read() };
    }, [`${second!.name} · iPhone`, `${first!.name} · iPhone`]);
    const fadingIn = [{ duration: 500, from: "0" }];
    expect(switches).toEqual({
      forward: {
        transition: "running",
        artboards: [
          { id: first!.id, outgoing: true, titleVisible: false, fades: [] },
          { id: second!.id, outgoing: false, titleVisible: true, fades: fadingIn },
        ],
        layerLists: ["closing", "opening"],
      },
      backward: {
        transition: "running",
        artboards: [
          { id: second!.id, outgoing: true, titleVisible: false, fades: [] },
          { id: first!.id, outgoing: false, titleVisible: true, fades: fadingIn },
        ],
        layerLists: ["closing", "opening"],
      },
    });
    await expect.poll(() => viewport.getAttribute("data-view-transition")).toBe("idle");
    expect(await artboardStack()).toEqual({ artboards: [first!.id], animations: 0 });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await screenButton(second).click();
    await expect.poll(() => screenButton(second).getAttribute("aria-current")).toBe("true");
    expect(await artboardStack()).toEqual({ artboards: [second!.id], animations: 0 });
    expect(await viewport.getAttribute("data-view-transition")).toBe("idle");
  });

  it("supports overview, extensible add, canvas patterns, zoom, and hand pan", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    // Overview is a projection of every isolated screen in export order.
    const screenAdd = page.getByRole("button", { name: "Add screen", exact: true });
    const duplicateCurrent = page.getByRole("menu", { name: "Add screen options", exact: true })
      .getByRole("menuitem", { name: "Duplicate current", exact: true });
    const baseScreenCount = project().screens.length;
    await screenAdd.click();
    await duplicateCurrent.click();
    await expect.poll(() => project().screens.length, { timeout: 10_000 }).toBe(baseScreenCount + 1);
    await screenAdd.click();
    await duplicateCurrent.click();
    await expect.poll(() => project().screens.length, { timeout: 10_000 }).toBe(baseScreenCount + 2);
    await expect.poll(() => page.getByTestId("overview-artboards").locator("canvas").count()).toBe(baseScreenCount + 2);

    // The creation catalog inserts schema-valid elements through the existing persistence path.
    await page.getByRole("button", { name: "Add element" }).click();
    const activeIndex = project().screens.length - 1;
    const activeBefore = project().screens[activeIndex]!.elements.length;
    await page.getByRole("button", { name: "+ Shape" }).click();
    await expect.poll(() => project().screens[activeIndex]!.elements.length, { timeout: 10_000 }).toBe(activeBefore + 1);

    await blurToBody(page);
    await page.keyboard.press("t");
    await expect.poll(() => project().screens[activeIndex]!.elements.length, { timeout: 10_000 }).toBe(activeBefore + 2);
    expect(project().screens[activeIndex]!.elements.at(-1)!.type).toBe("text");

    const viewport = page.getByTestId("canvas-viewport");
    const patternTrigger = page.getByRole("button", { name: "Canvas background: Dots" });
    await patternTrigger.click();
    const patternMenu = page.getByRole("menu", { name: "Canvas background" });
    await expect.poll(() => patternMenu.isVisible()).toBe(true);
    await expect.poll(() => page.getByRole("menuitemradio", { name: "Dots" })
      .evaluate((node) => document.activeElement === node)).toBe(true);
    await page.keyboard.press("ArrowDown");
    const gridPattern = page.getByRole("menuitemradio", { name: "Grid" });
    await expect.poll(() => gridPattern.evaluate((node) => document.activeElement === node)).toBe(true);
    await page.keyboard.press("Enter");
    await expect.poll(() => viewport.getAttribute("data-pattern")).toBe("grid");
    const updatedPatternTrigger = page.getByRole("button", { name: "Canvas background: Grid" });
    await expect.poll(() => updatedPatternTrigger.evaluate((node) => document.activeElement === node)).toBe(true);
    await updatedPatternTrigger.click();
    await expect.poll(() => gridPattern.getAttribute("aria-checked")).toBe("true");
    await page.keyboard.press("Escape");
    await expect.poll(() => patternMenu.isVisible()).toBe(false);
    await expect.poll(() => updatedPatternTrigger.evaluate((node) => document.activeElement === node)).toBe(true);

    const zoomControls = page.getByLabel("Zoom controls");
    const percent = zoomControls.locator("button").filter({ hasText: "%" });
    const beforeZoom = await percent.textContent();
    await viewport.dispatchEvent("wheel", { deltaY: -120, ctrlKey: true });
    await expect.poll(() => percent.textContent()).not.toBe(beforeZoom);

    await page.getByRole("button", { name: "Focus" }).click();
    await expect.poll(() => page.getByTestId("focus-artboard").locator("canvas").count()).toBe(1);
    await page.getByRole("button", { name: "Overview" }).click();

    await percent.click(); // reset to 100%, making the overview scrollable
    await page.getByRole("button", { name: "Hand tool" }).click();
    const box = await viewport.boundingBox();
    expect(box).not.toBeNull();
    const beforePan = await viewport.evaluate((node) => (node as HTMLElement).scrollTop);
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2 + 140, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => viewport.evaluate((node) => (node as HTMLElement).scrollTop)).not.toBe(beforePan);

    await zoomControls.getByRole("button", { name: "Fit" }).click();
    await expect.poll(async () => Number.parseInt((await percent.textContent()) ?? "100", 10)).toBeLessThan(100);
  });
});
