// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
// Keyboard focus after selection changes, menus, deletes, and dialogs.
import { describe, it, expect } from "vitest";
import type { Page } from "playwright";
import { useSampleEditor } from "./support/sample-editor-test-fixtures.js";

const { editor, project, heroLayer } = useSampleEditor("focus-e2e-");
const { openEditor } = editor;

describe("keyboard focus never drops to the page behind a selection", () => {
  const focusedLabel = (page: Page) => page.evaluate(() => {
    const active = document.activeElement;
    return active?.getAttribute("aria-label") ?? active?.textContent?.trim() ?? active?.tagName;
  });
  // ArrowDown nudges by 10 px and Backspace deletes the selection whenever focus is on <body>.
  const expectKeysLeave = async (page: Page, id: string) => {
    const before = heroLayer(id);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(800);
    expect(heroLayer(id)).toEqual(before);
  };
  const selectLayer = async (page: Page, name: string) => {
    await page.getByRole("button", { name, exact: true }).click();
  };

  it("moves focus to the replacement control when an optional effect toggles", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await selectLayer(page, "Hero support");
    await page.getByRole("button", { name: "Add shadow", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => heroLayer("hero-support")?.shadow).toBeTruthy();
    expect(await focusedLabel(page)).toBe("Remove shadow");
    await expectKeysLeave(page, "hero-support");

    // Undo removes the focused button too, without any click on it.
    await page.keyboard.press("Control+z");
    await expect.poll(() => heroLayer("hero-support")?.shadow ?? null).toBeNull();
    expect(await focusedLabel(page)).toBe("Add shadow");
    await expectKeysLeave(page, "hero-support");
  });

  it("returns focus from the layer menu to its trigger, or a live control after a delete", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await selectLayer(page, "Hero support");
    const openMenu = async (layer: string) => {
      await page.getByRole("button", { name: `More actions for ${layer}`, exact: true }).focus();
      await page.keyboard.press("Enter");
      // The menu focuses its first item one frame after opening, which would pull focus off an item focused sooner.
      await expect.poll(() => focusedLabel(page)).toBe("Rename layer");
    };

    for (const item of ["Lock layer", "Hide layer"]) {
      await openMenu("Hero headline");
      await page.getByRole("menuitem", { name: item, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => focusedLabel(page)).toBe("More actions for Hero headline");
      await expectKeysLeave(page, "hero-support");
    }

    await openMenu("Hero headline");
    await page.getByRole("menuitem", { name: "Delete layer", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => heroLayer("headline")).toBeUndefined();
    expect(await focusedLabel(page)).toBe("Add element");
    await expectKeysLeave(page, "hero-support");
  });

  it("keeps focus in the inspector when a multi-selection action replaces its section", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const hero = page.getByRole("list", { name: "Layers for Hero", exact: true });
    const selectBoth = async () => {
      await hero.getByRole("button", { name: "Hero headline", exact: true }).click();
      await hero.getByRole("button", { name: "Hero support", exact: true }).click({ modifiers: ["Shift"] });
    };

    await selectBoth();
    await page.getByRole("button", { name: "Delete selected", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => heroLayer("headline")).toBeUndefined();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("tab");
    const layers = project().screens[0]!.elements.length;
    await page.keyboard.press("t");
    await page.waitForTimeout(800);
    expect(project().screens[0]!.elements.length).toBe(layers);

    await page.keyboard.press("Control+z");
    await expect.poll(() => heroLayer("headline")).toBeTruthy();
    await selectBoth();
    await page.getByRole("button", { name: /^Group/ }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => heroLayer("headline")).toBeUndefined();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("role"))).toBe("tab");
    const groupedLayers = project().screens[0]!.elements.length;
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(800);
    expect(project().screens[0]!.elements.length).toBe(groupedLayers);
  });

  it("lands on the active screen row after deleting a screen", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const saveFastSupport = () => project().screens.find((screen) => screen.id === "save-fast")!
      .elements.find((element) => element.id === "save-fast-support")!;
    await page.getByRole("button", { name: /^Save Fast · /, exact: false }).first().click();
    await page.getByRole("button", { name: "Save fast support", exact: true }).click();
    await expect.poll(() => page.getByTestId("editor-stage").first().getAttribute("data-selection-count")).toBe("1");

    const deleteHero = page.getByRole("button", { name: "Delete Hero", exact: true }).first();
    await deleteHero.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Delete screen?" });
    // Cancelling keeps the live trigger: the fallback only stands in for a removed one.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await expect.poll(() => focusedLabel(page)).toBe("Delete Hero");
    await page.keyboard.press("Enter");
    // DialogShell takes focus one frame after opening, which would pull it off a control focused sooner.
    await expect.poll(() => focusedLabel(page)).toBe("Delete screen?");
    await dialog.getByRole("button", { name: "Delete screen", exact: true }).focus();
    expect(await focusedLabel(page)).toBe("Delete screen");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });

    await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-screen-id"))).toBe(true);
    const before = { ...saveFastSupport() };
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(800);
    expect(saveFastSupport()).toEqual(before);
  });

  it("returns focus to the layout selector after a dialog opened from its menu", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await selectLayer(page, "Hero support");
    const trigger = () => page.getByRole("button", { name: /^Active layout: / });
    const closeWithEscape = async () => {
      await page.getByRole("dialog").waitFor({ state: "visible" });
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      await expect.poll(() => focusedLabel(page)).toBe("Active layout: Default");
      await expectKeysLeave(page, "hero-support");
    };

    await trigger().click();
    await page.getByRole("menuitem", { name: "Create layout" }).click();
    await closeWithEscape();

    await trigger().click();
    await page.getByRole("button", { name: "More actions for Default", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Rename/ }).click();
    await closeWithEscape();

    await trigger().click();
    await page.getByRole("menuitem", { name: "Create layout" }).click();
    const dialog = page.getByRole("dialog", { name: "Create layout" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Second");
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    await expect.poll(() => focusedLabel(page)).toBe("Active layout: Second");

    await trigger().click();
    await page.getByRole("button", { name: "More actions for Second", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Delete/ }).click();
    const confirm = page.getByRole("dialog", { name: "Delete layout?" });
    await confirm.getByRole("button", { name: "Delete layout", exact: true }).click();
    await confirm.waitFor({ state: "detached" });
    await expect.poll(() => focusedLabel(page)).toBe("Active layout: Default");
    const layers = project().screens[0]!.elements.length;
    await page.keyboard.press("t");
    await page.waitForTimeout(800);
    expect(project().screens[0]!.elements.length).toBe(layers);
  });

  it("returns focus to the add menu after its template dialog closes", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await selectLayer(page, "Hero support");
    await page.getByRole("button", { name: "Add screen", exact: true }).click();
    await page.getByRole("menuitem", { name: "From screen template" }).click();
    await page.getByRole("dialog").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await expect.poll(() => focusedLabel(page)).toBe("Add screen");
    await expectKeysLeave(page, "hero-support");
  });

  it("lands on a real control when the dialog's opener ends up disabled", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const screens = () => project().screens.length;
    const total = screens();
    await page.getByRole("button", { name: /^13" /, exact: false }).first().click();
    const remove = page.getByRole("button", { name: "Remove size…", exact: true });
    await remove.click();
    const confirm = page.getByRole("dialog", { name: /^Remove output/ });
    await confirm.getByRole("button", { name: "Remove output", exact: true }).click();
    await confirm.waitFor({ state: "detached" });
    await expect.poll(() => screens()).toBeLessThan(total);
    expect(await remove.isDisabled()).toBe(true);

    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    const remaining = screens();
    const layers = project().screens.flatMap((screen) => screen.elements).length;
    await page.keyboard.press("t");
    await page.waitForTimeout(800);
    expect(screens()).toBe(remaining);
    expect(project().screens.flatMap((screen) => screen.elements).length).toBe(layers);
  });

  it("renames a layer with Enter, cancels with Escape, and returns focus to the row", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await selectLayer(page, "Hero support");
    const rename = async (typed: string, key: "Enter" | "Escape") => {
      await page.getByRole("button", { name: /^More actions for Hero support/ }).focus();
      await page.keyboard.press("Enter");
      await page.getByRole("menuitem", { name: "Rename layer", exact: true }).click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(typed);
      await page.keyboard.press(key);
    };

    await rename("Cancelled", "Escape");
    const list = page.getByRole("list", { name: "Layers for Hero", exact: true });
    await expect.poll(() => focusedLabel(page)).toBe("More actions for Hero support");
    expect(await list.isVisible()).toBe(true);
    await page.waitForTimeout(800);
    expect(heroLayer("hero-support")?.name).toBe("Hero support");
    await expectKeysLeave(page, "hero-support");

    await rename("Renamed", "Enter");
    await expect.poll(() => heroLayer("hero-support")?.name).toBe("Renamed");
    await expect.poll(() => focusedLabel(page)).toBe("More actions for Renamed");
    await expectKeysLeave(page, "hero-support");
  });
});

describe("dialog focus", () => {
  const openCreateLayout = async (page: Page) => {
    await page.getByRole("button", { name: "Active layout: Default", exact: true }).click();
    await page.getByRole("menuitem", { name: /Create layout/ }).click();
    return page.getByRole("dialog", { name: "Create layout" });
  };

  it("types into the first body field and keeps Space away from the Close button", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const dialog = await openCreateLayout(page);
    await dialog.waitFor({ state: "visible" });
    await expect.poll(() => dialog.getByRole("textbox", { name: "Name" }).evaluate((element) => element === document.activeElement)).toBe(true);
    await page.keyboard.type("My layout");
    expect(await dialog.getByRole("textbox", { name: "Name" }).inputValue()).toBe("My layout");
    await dialog.waitFor({ state: "visible" });
  });

  it("starts in the body rather than on the header Close button", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    await page.keyboard.press("Control+e");
    const exportDialog = page.getByRole("dialog", { name: "Export" });
    await exportDialog.waitFor({ state: "visible" });
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[role='dialog'] header") === null
      && document.activeElement?.closest("[role='dialog']") !== null)).toBe(true);
  });

  it("brings Tab and Shift+Tab back when focus has left the modal", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });
    const dialog = await openCreateLayout(page);
    await dialog.waitFor({ state: "visible" });
    const focusBehindDialog = () => page.getByRole("button", { name: "Find screen or layer", exact: true }).focus();
    const inDialog = () => page.evaluate(() => document.activeElement?.closest("[role='dialog']") !== null);

    // DialogShell takes focus one frame after opening, which would undo a move made sooner.
    await expect.poll(inDialog).toBe(true);
    await focusBehindDialog();
    expect(await inDialog()).toBe(false);
    await page.keyboard.press("Tab");
    expect(await inDialog()).toBe(true);

    await focusBehindDialog();
    await page.keyboard.press("Shift+Tab");
    expect(await inDialog()).toBe(true);
  });
});
