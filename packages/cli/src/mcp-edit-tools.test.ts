// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { call, cleanupMcpTests, connect, projectFolder, saved, screen, textOf } from "./mcp-test-support.js";

afterEach(cleanupMcpTests);

type SavedScreen = { id: string; storeTargetId?: string; variantOf?: string; elements: Array<{ id: string; type: string; children?: Array<{ type: string; assetUrl?: string }> }> };

describe("project and screen names", () => {
  it("targets a single layout for a screen rename and the whole project for a project rename", async () => {
    const { projectPath } = await projectFolder([
      { id: "one", name: "One", mode: "isolated", screens: [screen("hero", "en")] },
      { id: "two", name: "Two", mode: "connected", screens: [screen("hero", "en")] },
    ]);
    const client = await connect({ project: projectPath });
    const before = await readFile(projectPath, "utf8");
    expect((await call(client, "rename_screen", { screen: "hero", name: "X" })).isError).toBe(true);
    expect((await call(client, "rename_project", { name: " " })).isError).toBe(true);
    expect(await readFile(projectPath, "utf8")).toBe(before);
    expect((await call(client, "rename_project", { name: "New name" })).isError).toBeFalsy();
    expect((await call(client, "rename_screen", { layout: "Two", screen: "hero", name: "Cover" })).isError).toBeFalsy();
    expect(await saved(projectPath)).toMatchObject({
      meta: { name: "New name" },
      layouts: [{ screens: [{ id: "hero", name: "hero" }] }, { screens: [{ id: "hero", name: "Cover" }] }],
    });
  });
});

it("corrects a locale's direction without repositioning the text", async () => {
  const { projectPath } = await projectFolder();
  const client = await connect({ project: projectPath });
  const result = await call(client, "set_locale_direction", { locale: "en", direction: "rtl", preserveGeometry: true });
  expect(result.isError, textOf(result)).toBeFalsy();
  expect((await saved(projectPath)).layouts[0].screens[0]).toMatchObject({
    direction: "rtl", elements: [{ x: 0, align: "right" }, { x: 0, align: "right" }],
  });
});

describe("layout tools", () => {
  it("adds, duplicates, renames, switches mode, prefers, and removes layouts", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });

    const added = await call(client, "add_layout", { name: "Summer", mode: "isolated" });
    expect(added.isError, textOf(added)).toBeFalsy();
    expect(textOf(added)).toMatch(/^1 default Default mode=isolated preferred\n2 \S+ Summer mode=isolated$/);
    expect((await call(client, "duplicate_layout", { layout: "Default", name: "Copy" })).isError).toBeFalsy();
    expect((await call(client, "rename_layout", { layout: "Copy", name: "Winter" })).isError).toBeFalsy();
    expect((await call(client, "set_layout_mode", { layout: "Winter", mode: "connected" })).isError).toBeFalsy();
    const preferred = await call(client, "prefer_layout", { layout: "Winter" });
    expect(textOf(preferred)).toMatch(/Winter mode=connected preferred$/m);

    let layouts = (await saved(projectPath)).layouts as Array<{ name: string; mode: string; screens: unknown[] }>;
    expect(layouts.map(({ name, mode }) => `${name}:${mode}`)).toEqual(["Default:isolated", "Winter:connected", "Summer:isolated"]);
    expect(layouts[1]!.screens).toHaveLength(1);

    expect((await call(client, "remove_layout", { layout: "Summer" })).isError).toBeFalsy();
    layouts = (await saved(projectPath)).layouts;
    expect(layouts.map(({ name }) => name)).toEqual(["Default", "Winter"]);
  });

  it("refuses an unknown layout, a bad mode, and removing the last layout", async () => {
    const { projectPath } = await projectFolder();
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    expect((await call(client, "rename_layout", { layout: "Nope", name: "X" })).isError).toBe(true);
    expect(textOf(await call(client, "add_layout", { name: "X", mode: "grid" }))).toMatch(/Input validation error/);
    const last = await call(client, "remove_layout", { layout: "default" });
    expect(last.isError).toBe(true);
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });
});

describe("screen size tools", () => {
  it("adds, fills, syncs, and removes an exact store size", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });

    const added = await call(client, "add_screen_size", { screen: "hero", size: "6.9" });
    expect(added.isError, textOf(added)).toBeFalsy();
    let screens = (await saved(projectPath)).layouts[0].screens as SavedScreen[];
    expect(screens.map(({ storeTargetId, variantOf }) => `${storeTargetId ?? "lead"}:${variantOf ?? "-"}`)).toEqual(["lead:-", "6.9:hero"]);

    expect((await call(client, "fill_screen_sizes", { screen: "hero" })).isError).toBeFalsy();
    const synced = await call(client, "sync_screen_sizes", { screen: "hero", mode: "independent" });
    expect(synced.isError, textOf(synced)).toBeFalsy();
    expect(textOf(synced)).toMatch(/independent/);

    const removed = await call(client, "remove_screen_size", { screen: "hero", size: "6.9" });
    expect(removed.isError, textOf(removed)).toBeFalsy();
    screens = (await saved(projectPath)).layouts[0].screens;
    expect(screens.map(({ id }) => id)).toEqual(["hero"]);
  });

  it("refuses the lead size and an unknown size id", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "add_screen_size", { screen: "hero", size: "6.3" }))).toMatch(/lead size/);
    expect((await call(client, "add_screen_size", { screen: "hero", size: "99" })).isError).toBe(true);
    expect(textOf(await call(client, "sync_screen_sizes", { screen: "hero", mode: "sometimes" }))).toMatch(/Input validation error/);
  });
});

/** A 200x400 bezel: opaque frame, transparent corners, and a 160x360 transparent screen at 20,20. */
async function bezelPng(): Promise<Buffer> {
  const width = 200;
  const height = 400;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const corner = (x < 4 || x >= width - 4) && (y < 4 || y >= height - 4);
      const inside = x >= 20 && x < 180 && y >= 20 && y < 380;
      data.fill(16, offset, offset + 3);
      data[offset + 3] = corner || inside ? 0 : 255;
    }
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

describe("add_bezel", () => {
  it("adds a bezel group with a detected or given screen area", async () => {
    const { dir, projectPath } = await projectFolder();
    await writeFile(join(dir, "assets", "bezel.png"), await bezelPng());
    const client = await connect({ project: projectPath });

    const detected = await call(client, "add_bezel", { screen: "hero", bezel: "assets/bezel.png", screenshot: "assets/shot.png" });
    expect(detected.isError, textOf(detected)).toBeFalsy();
    expect(textOf(detected)).toMatch(/screen area 160x360 at 20,20 of the 200x400 bezel \(detected\)/);

    const given = await call(client, "add_bezel", {
      screen: "hero", bezel: "assets/bezel.png", screenshot: "assets/shot.png",
      screenArea: { x: 10, y: 10, width: 180, height: 380 }, screenRadius: 12, x: 100, y: 200, width: 600,
    });
    expect(given.isError, textOf(given)).toBeFalsy();
    expect(textOf(given)).toMatch(/screen area 180x380 at 10,10 of the 200x400 bezel$/m);

    const groups = ((await saved(projectPath)).layouts[0].screens[0] as SavedScreen).elements.filter(({ type }) => type === "group");
    expect(groups).toHaveLength(2);
    expect(groups[1]).toMatchObject({ x: 100, y: 200, width: 600 });
    expect(groups[1]!.children!.map(({ assetUrl }) => assetUrl)).toEqual(["assets/shot.png", "assets/bezel.png"]);
  });

  it("refuses images outside the project folder and a malformed screen area", async () => {
    const { projectPath } = await projectFolder();
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    const outside = await call(client, "add_bezel", { screen: "hero", bezel: "../bezel.png", screenshot: "assets/shot.png" });
    expect(outside.isError).toBe(true);
    const area = await call(client, "add_bezel", {
      screen: "hero", bezel: "assets/shot.png", screenshot: "assets/shot.png", screenArea: { x: 0, y: 0, width: 0, height: 4 },
    });
    expect(textOf(area)).toMatch(/Input validation error/);
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("needs a layout when the project has several", async () => {
    const { projectPath } = await projectFolder([
      { id: "a", name: "A", mode: "isolated", screens: [screen("hero", "en")] },
      { id: "b", name: "B", mode: "isolated", screens: [screen("hero", "en")] },
    ]);
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "add_screen_size", { screen: "hero", size: "6.9" }))).toMatch(/multiple layouts/);
    expect((await call(client, "add_screen_size", { screen: "hero", size: "6.9", layout: "b" })).isError).toBeFalsy();
  });
});
