// SPDX-License-Identifier: Apache-2.0
// Output sizes: store-target variants, synchronized screen slots, and added store families.
import { describe, it, expect } from "vitest";
import { useWorkspaceEditor } from "./support/editor-workspace-test-fixtures.js";

const { editor, project } = useWorkspaceEditor();
const { openEditor } = editor;

describe("editor workspace", () => {
  it("adds an independent store-target row without leaving the master output", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    const masterBefore = structuredClone(project().screens[0]!);
    const sizesBar = page.getByRole("region", { name: "Sizes", exact: true });
    const addSize = sizesBar.getByRole("button", { name: "Add size", exact: true });
    await expect.poll(() => addSize.count(), { timeout: 5_000 }).toBe(1);
    await addSize.click();
    await page.getByRole("menuitem", { name: 'iPhone 14 Plus · 13 Pro Max · 12 Pro Max +4', exact: true }).click();

    await expect.poll(() => project().screens.filter((screen) => screen.storeTargetId === "6.5").length, { timeout: 10_000 }).toBe(1);
    const persisted = project();
    const masterAfter = persisted.screens.find((screen) => screen.id === masterBefore.id)!;
    const variant = persisted.screens.find((screen) => screen.storeTargetId === "6.5")!;
    expect(masterAfter.artboard).toEqual(masterBefore.artboard);
    expect(masterAfter.elements).toEqual(masterBefore.elements);
    expect(variant).toMatchObject({
      variantOf: masterBefore.id,
      artboard: { width: 1284, height: 2778 },
    });
    expect(variant.id).not.toBe(masterBefore.id);
    expect(variant.elements[0]!.id).not.toBe(masterBefore.elements[0]!.id);
    expect(await page.getByText("Artboard", { exact: true }).count()).toBe(1);
    const artboardMode = page.getByRole("group", { name: "Artboard size mode" });
    expect(await artboardMode.getByRole("button", { name: "Use Store size" }).getAttribute("aria-pressed"))
      .toBe("true");
    expect(await page.getByText('Exports at 1206 × 2622 px for iPhone Dynamic Island · Medium.', { exact: true }).count()).toBe(1);
    const targetChip = sizesBar.getByRole("button", { name: "Face ID · Large 1284×2778 Variant", exact: true });
    const leadChip = sizesBar.getByRole("button", { name: "Dynamic Island · Medium 1206×2622 Master", exact: true });
    await expect.poll(() => targetChip.count()).toBe(1);
    expect(await leadChip.getAttribute("title")).toContain("iPhone 18 Pro");
    expect(await sizesBar.getByText("(lead)").count()).toBe(0);

    const outputFamilies = page.getByTestId("overview-output-family");
    await expect.poll(() => outputFamilies.count()).toBe(1);
    const iphoneOutput = outputFamilies.filter({ has: page.getByText("App Store · iPhone", { exact: true }) });
    expect(await iphoneOutput.getAttribute("data-editing")).toBe("true");
    const sizeRows = iphoneOutput.getByTestId("overview-size-row");
    await expect.poll(() => sizeRows.count()).toBe(2);
    const masterSizeRow = iphoneOutput.locator('[data-testid="overview-size-row"][data-size-kind="master"]');
    const variantSizeRow = iphoneOutput.locator('[data-testid="overview-size-row"][data-size-kind="variant"]');
    expect(await iphoneOutput.getByText('Dynamic Island · Medium', { exact: true }).count()).toBe(1);
    expect(await iphoneOutput.getByText('iPhone Dynamic Island · Medium (lead)', { exact: true }).count()).toBe(0);
    expect(await masterSizeRow.getAttribute("data-editing")).toBe("true");
    expect(await variantSizeRow.count()).toBe(1);
    expect(await variantSizeRow.getAttribute("data-editing")).toBe("false");
    expect(await variantSizeRow.getByTestId("output-identity-role").textContent()).toBe("variant");
    expect(await iphoneOutput.getByTestId("output-identity-role").first().textContent()).toBe("master");

    await targetChip.click();
    await expect.poll(() => page.getByText('Exports at 1284 × 2778 px for iPhone Face ID · Large.', { exact: true }).count()).toBe(1);
    expect(await artboardMode.getByRole("button", { name: "Use Store size" }).getAttribute("aria-pressed"))
      .toBe("true");
    await artboardMode.getByRole("button", { name: "Use custom artboard size" }).click();
    expect(await page.getByRole("spinbutton", { name: "W", exact: true }).inputValue()).toBe("1284");
    expect(await page.getByRole("spinbutton", { name: "H", exact: true }).inputValue()).toBe("2778");
    expect(await page.getByText(
      "Apply resizes every screen at this export size and fits each composition.",
      { exact: true },
    ).count()).toBe(1);
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(await targetChip.getAttribute("aria-current")).toBe("true");
    expect(await iphoneOutput.getAttribute("data-editing")).toBe("true");
    expect(await masterSizeRow.getAttribute("data-editing")).toBe("false");
    expect(await variantSizeRow.getAttribute("data-editing")).toBe("true");
    expect(await variantSizeRow.getByText("Editing", { exact: true }).count()).toBe(1);

    await leadChip.click();
    const siblingMaster = project().screens.find((candidate) => (
      candidate.variantOf === undefined
      && candidate.platform === masterBefore.platform
      && candidate.device === masterBefore.device
      && candidate.locale === masterBefore.locale
      && candidate.id !== masterBefore.id
    ))!;
    await page.getByRole("button", {
      name: `${siblingMaster.name} · iPhone`,
      exact: true,
    }).click();
    await expect.poll(() => targetChip.count()).toBe(1);
    const removeSize = sizesBar.getByRole("button", { name: "Remove size…", exact: true });
    expect(await removeSize.isDisabled()).toBe(true);
    await targetChip.click();

    await removeSize.click();
    const confirmation = page.getByRole("dialog", { name: "Remove output size?", exact: true });
    const confirmationBox = await confirmation.boundingBox();
    expect(confirmationBox).not.toBeNull();
    expect(Math.abs(confirmationBox!.x + confirmationBox!.width / 2 - 720)).toBeLessThan(2);
    const confirmButton = confirmation.getByRole("button", { name: "Remove output", exact: true });
    expect((await confirmButton.boundingBox())!.height).toBeLessThanOrEqual(32);
    await confirmButton.click();
    await expect.poll(() => project().screens.filter((screen) => screen.storeTargetId === "6.5").length, { timeout: 10_000 }).toBe(0);
    expect(project().screens.find((screen) => screen.id === masterBefore.id)!.artboard).toEqual(masterBefore.artboard);
  });

  it("adds a new screen to the exact store-target variant being edited", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    const sizesBar = page.getByRole("region", { name: "Sizes", exact: true });
    await sizesBar.getByRole("button", { name: "Add size", exact: true }).click();
    await page.getByRole("menuitem", { name: 'iPhone 14 Plus · 13 Pro Max · 12 Pro Max +4', exact: true }).click();
    const targetChip = sizesBar.getByRole("button", { name: "Face ID · Large 1284×2778 Variant", exact: true });
    await targetChip.click();
    await expect.poll(() => page.getByRole("list", { name: "Screens for en · iPhone" })
      .locator(":scope > [role='listitem']").count()).toBe(1);

    await page.getByRole("button", { name: "Add screen", exact: true }).click();
    await page.getByRole("menuitem", { name: "Blank screen", exact: true }).click();

    await expect.poll(() => project().screens.filter((screen) => screen.storeTargetId === "6.5").length, {
      timeout: 10_000,
    }).toBe(2);
    const persisted = project();
    expect(persisted.screens.filter((screen) => screen.variantOf === undefined)).toHaveLength(3);
    const addedVariant = persisted.screens.find((screen) => (
      screen.storeTargetId === "6.5" && screen.name === "Untitled"
    ));
    expect(addedVariant).toMatchObject({
      device: "iphone",
      variantOf: expect.any(String),
      artboard: { width: 1284, height: 2778 },
      elements: [],
    });
    expect(persisted.screens.find((screen) => screen.id === addedVariant!.variantOf)).toMatchObject({
      name: "Save Fast",
      device: "iphone",
      artboard: { width: 1206, height: 2622 },
    });
    await expect.poll(() => page.getByRole("list", { name: "Screens for en · iPhone" })
      .locator(":scope > [role='listitem']").count()).toBe(2);
    expect(await page.getByRole("button", { name: "Untitled · iPhone", exact: true })
      .getAttribute("aria-current")).toBe("true");
    expect(await targetChip.getAttribute("aria-current")).toBe("true");
  });

  it("keeps screen slots one-to-one only when synchronization is enabled", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    const sizesBar = page.getByRole("region", { name: "Sizes", exact: true });
    await sizesBar.getByRole("button", { name: "Add size", exact: true }).click();
    await page.getByRole("menuitem", { name: 'iPhone 14 Plus · 13 Pro Max · 12 Pro Max +4', exact: true }).click();
    const targetChip = sizesBar.getByRole("button", { name: "Face ID · Large 1284×2778 Variant", exact: true });
    await targetChip.click();
    await expect.poll(() => project().screens.filter((screen) => screen.storeTargetId === "6.5").length, {
      timeout: 10_000,
    }).toBe(1);

    const slotBehavior = page.getByRole("group", { name: "Screen structure behavior", exact: true });
    await slotBehavior.getByRole("button", { name: "Sync sizes", exact: true }).click();
    await expect.poll(() => project().screenSetPolicies?.[0]?.mode, { timeout: 10_000 })
      .toBe("synchronized");
    await expect.poll(() => project().screens.filter((screen) => screen.storeTargetId === "6.5").length, {
      timeout: 10_000,
    }).toBe(3);

    await page.getByRole("button", { name: "Add screen", exact: true }).click();
    await page.getByRole("menuitem", { name: "Blank screen", exact: true }).click();

    await expect.poll(() => ({
      primary: project().screens.filter((screen) => screen.storeTargetId === undefined).length,
      exact: project().screens.filter((screen) => screen.storeTargetId === "6.5").length,
    }), { timeout: 10_000 }).toEqual({ primary: 4, exact: 4 });
    const persisted = project();
    const primaryIds = persisted.screens
      .filter((screen) => screen.storeTargetId === undefined)
      .map((screen) => screen.id);
    expect(persisted.screens
      .filter((screen) => screen.storeTargetId === "6.5")
      .map((screen) => screen.variantOf)).toEqual(primaryIds);
  });

  it("creates and opens an independent iPad output set without changing iPhone roots", async () => {
    const page = await openEditor({ width: 1440, height: 1000 });

    const iphoneBefore = structuredClone(project().screens.filter((screen) =>
      screen.platform === "apple" && screen.device === "iphone" && screen.variantOf === undefined,
    ));
    const sizesBar = page.getByRole("region", { name: "Sizes", exact: true });
    const addOutput = sizesBar.getByRole("button", { name: "Add size", exact: true });
    await expect.poll(() => addOutput.count(), { timeout: 5_000 }).toBe(1);
    await addOutput.click();
    await page.getByRole("menuitem", { name: "App Store · iPad", exact: true }).click();

    await expect.poll(() => project().screens.filter((screen) => screen.device === "ipad").length, { timeout: 10_000 }).toBe(3);
    const persisted = project();
    const ipadRoots = persisted.screens.filter((screen) => screen.device === "ipad");
    expect(ipadRoots.every((screen) =>
      screen.variantOf === undefined
      && screen.artboard.width === 2064
      && screen.artboard.height === 2752
    )).toBe(true);
    expect(persisted.screens.filter((screen) => screen.device === "iphone" && screen.variantOf === undefined)).toEqual(iphoneBefore);
    const masterChip = (family: string) => sizesBar.getByRole("group", { name: `${family} sizes`, exact: true })
      .getByRole("button", { name: / Master$/ });
    const ipadMaster = masterChip("App Store · iPad");
    await expect.poll(() => ipadMaster.getAttribute("aria-current")).toBe("true");

    const structureToggle = page.getByRole("button", { name: "Layers panel", exact: true });
    if ((await structureToggle.getAttribute("aria-pressed")) !== "true") await structureToggle.click();

    expect(await page.getByRole("button", { name: "Output family for en", exact: true }).count()).toBe(0);
    expect(await page.getByRole("button", { name: /Open Store Outputs for/ }).count()).toBe(0);

    const outputFamilies = page.getByTestId("overview-output-family");
    await expect.poll(() => outputFamilies.count()).toBe(2);
    expect(await page.locator('[data-testid="overview-output-family"][data-editing="true"]').count()).toBe(1);
    const activeOutputRow = outputFamilies.filter({ hasText: "App Store · iPad" });
    expect(await activeOutputRow.getAttribute("data-editing")).toBe("true");
    const inactiveOutputRows = page.locator('[data-testid="overview-output-family"][data-editing="false"]');
    expect(await inactiveOutputRows.count()).toBe(1);

    await page.getByRole("button", { name: "Close inspector", exact: true }).click();
    await expect.poll(() => page.locator('[data-editor-side-panel="right"]').getAttribute("data-state"))
      .toBe("closed");
    expect(await sizesBar.isVisible()).toBe(true);
    await page.getByRole("button", { name: "Inspect", exact: true }).click();
    await expect.poll(() => page.getByRole("group", { name: "Screen structure behavior", exact: true }).count()).toBe(1);
    expect(await page.getByRole("heading", { name: "Destinations", exact: true }).count()).toBe(0);

    const ipadScreens = page.getByRole("list", { name: "Screens for en · iPad", exact: true });
    await expect.poll(() => ipadScreens.locator(":scope > [role='listitem']").count()).toBe(3);
    // The Screens → Layers tree scrolls with the panel while its header and Add screen stay pinned.
    expect(await page.getByRole("heading", { name: "Screens", exact: true }).locator("xpath=ancestor::header[1]")
      .evaluate((element) => getComputedStyle(element).position)).toBe("sticky");
    expect(await page.getByRole("button", { name: "Hero · iPhone", exact: true }).count()).toBe(0);

    await masterChip("App Store · iPhone").click();
    const iphoneScreens = page.getByRole("list", { name: "Screens for en · iPhone", exact: true });
    await expect.poll(() => iphoneScreens.locator(":scope > [role='listitem']").count()).toBe(3);
    expect(await page.getByRole("button", { name: "Hero · iPhone", exact: true }).getAttribute("aria-current"))
      .toBe("true");
    expect(await page.getByRole("button", { name: "Hero · iPad", exact: true }).count()).toBe(0);
    expect(await page.getByTestId("overview-output-families").getByRole("region").count()).toBe(2);

    await ipadMaster.click();

    const iphoneRow = page.getByRole("region", { name: "App Store · iPhone output", exact: true });
    const ipadRow = page.getByRole("region", { name: "App Store · iPad output", exact: true });
    const iphoneRowBox = (await iphoneRow.boundingBox())!;
    const ipadRowBox = (await ipadRow.boundingBox())!;
    expect(ipadRowBox.y).toBeGreaterThan(iphoneRowBox.y + iphoneRowBox.height);

    const zoomIn = page.getByRole("button", { name: "Zoom in", exact: true });
    for (let step = 0; step < 5; step += 1) await zoomIn.click();
    const overflow = await page.getByTestId("canvas-viewport").evaluate((viewport) => ({
      horizontal: viewport.scrollWidth > viewport.clientWidth,
      vertical: viewport.scrollHeight > viewport.clientHeight,
    }));
    expect(overflow).toEqual({ horizontal: true, vertical: true });

    const additionalFamilies = [
      "App Store · macOS",
      "App Store · tvOS",
      "App Store · watchOS",
      "Google Play · Phone",
      "Microsoft Store · Desktop",
    ];
    for (const label of additionalFamilies) {
      await addOutput.click();
      await page.getByRole("menuitem", { name: label, exact: true }).click();
      const family = masterChip(label);
      await expect.poll(() => family.getAttribute("aria-current"), {
        timeout: 10_000,
      }).toBe("true");
    }

    await expect.poll(() => page.getByTestId("overview-output-families").getByRole("region").count(), {
      timeout: 10_000,
    }).toBe(7);
    const cardGeometry = await page.getByTestId("overview-output-families")
      .locator("div[data-screen-id]")
      .evaluateAll((cards) => cards.map((card) => {
        const canvas = card.querySelector("canvas");
        const item = card.closest('[data-testid="artboard-preview-item"]');
        const label = item?.querySelector('[data-testid="artboard-preview-label"]');
        const caption = item?.querySelector('[data-testid="artboard-preview-caption"]');
        const metadataLabel = caption?.querySelector('[data-testid="artboard-preview-metadata"]');
        const cardRect = card.getBoundingClientRect();
        const canvasRect = canvas?.getBoundingClientRect();
        return {
          id: card.getAttribute("data-screen-id"),
          row: card.closest('[data-testid="overview-output-family"]')?.getAttribute("aria-label") ?? "",
          cardTop: cardRect.top,
          cardWidth: cardRect.width,
          cardHeight: cardRect.height,
          canvasWidth: canvasRect?.width ?? 0,
          canvasHeight: canvasRect?.height ?? 0,
          labelHeight: label?.clientHeight ?? 0,
          labelScrollHeight: label?.scrollHeight ?? 0,
          captionHeight: caption?.clientHeight ?? 0,
          captionScrollHeight: caption?.scrollHeight ?? 0,
          metadataVisible: metadataLabel !== null,
        };
      }));
    expect(cardGeometry).toHaveLength(21);
    expect(cardGeometry.every((entry) =>
      Math.abs(entry.cardWidth - entry.canvasWidth) < 1
      && Math.abs(entry.cardHeight - entry.canvasHeight) < 1,
    )).toBe(true);
    expect(cardGeometry.every((entry) =>
      entry.labelHeight === 20 && entry.labelScrollHeight === entry.labelHeight,
    )).toBe(true);
    expect(cardGeometry.every((entry) =>
      entry.captionHeight === 20 && entry.captionScrollHeight === entry.captionHeight,
    )).toBe(true);
    expect(cardGeometry.every((entry) => entry.metadataVisible)).toBe(true);
    const rowTops = cardGeometry.reduce<Record<string, number[]>>((groups, entry) => {
      (groups[entry.row] ??= []).push(entry.cardTop);
      return groups;
    }, {});
    expect(Object.values(rowTops).every((tops) => {
      return Math.max(...tops) - Math.min(...tops) < 1;
    })).toBe(true);

    const finalIphoneMaster = masterChip("App Store · iPhone");
    await finalIphoneMaster.click();
    await expect.poll(() => finalIphoneMaster.getAttribute("aria-current")).toBe("true");
  });
});
