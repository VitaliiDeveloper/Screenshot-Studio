// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, removeTempRoots } from "@screenshot-studio/core/test-support";
import { runExportCommand, singleExportFilename } from "./export-command.js";
import { commandDependencies, projectFixture, storeSpecsPath } from "./export-command-test-support.js";
import type { RenderOptions } from "./render-driver.js";

afterEach(removeTempRoots);

const COLOURS: Record<string, string> = { hero: "#ff0000", details: "#0000ff" };
const SHEET = "contact-sheets/apple-iphone-6.3-locale-en.png";

async function bundleFixture() {
  const fixture = await projectFixture();
  const project = JSON.parse(fixture.bytes);
  const [hero] = project.layouts[0].screens;
  project.layouts[0].screens.push({ ...hero, id: "details", name: "Details" });
  await writeFile(fixture.path, JSON.stringify(project));
  return { ...fixture, outDir: join(await realpath(fixture.root), "output") };
}

function run(fixture: { path: string; outDir: string }, { contactSheets = true, failing = [] as string[], flags = {} } = {}) {
  const slide = (screenId: string) => sharp({
    create: { width: 1206, height: 2622, channels: 3, background: COLOURS[screenId] ?? "#00ff00" },
  }).png().toBuffer();
  const runtime = commandDependencies(vi.fn(async ({ screenId }) => slide(screenId)));
  const renderScreenToPng = vi.fn(async ({ screenId }: RenderOptions) => {
    if (failing.includes(screenId)) throw new Error("Image missing or unreadable: assets/a.png");
    return slide(screenId);
  });
  return {
    lines: () => runtime.log.mock.calls.map(([line]) => line),
    done: runExportCommand({ project: fixture.path, out: fixture.outDir, ...flags }, storeSpecsPath, {
      ...runtime.dependencies,
      createRenderBrowserSession: vi.fn(async () => ({ renderScreenToPng, close: vi.fn(async () => undefined) })),
    }, { skipFailedScreens: true, contactSheets }),
  };
}

async function tileColours(path: string, count: number): Promise<number[][]> {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  // One row of equal tiles: sample the middle of each column band.
  return Array.from({ length: count }, (_, index) => {
    const x = Math.floor(((index + 0.5) / count) * info.width);
    const offset = (Math.floor(info.height / 2) * info.width + x) * info.channels;
    return [...data.subarray(offset, offset + 3)];
  });
}

describe("runExportCommand contact sheets", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("writes one sheet per device set from the published slides, in slide order, outside the store files", async () => {
    const fixture = await bundleFixture();
    const { done, lines } = run(fixture);

    await expect(done).resolves.toEqual({ exitCode: 0 });

    const sheet = join(fixture.outDir, SHEET);
    expect(await tileColours(sheet, 2)).toEqual([[255, 0, 0], [0, 0, 255]]);
    expect(lines().join("\n")).toContain(`Contact sheet ${sheet} (`);
    expect(lines().join("\n")).toMatch(/top to bottom:\n {2}1 hero\n {2}2 details/);
    expect(lines().some((line) => line.startsWith("Warning:"))).toBe(false);
    const zip = await readFile(join(fixture.outDir, "app-store-screenshots-bundle.zip"));
    expect(zip.includes("contact-sheets")).toBe(false);
  });

  it("leaves a slide that failed to render off the sheet", async () => {
    const fixture = await bundleFixture();
    const { done, lines } = run(fixture, { failing: ["hero"] });

    await expect(done).resolves.toEqual({ exitCode: 1 });

    expect(await tileColours(join(fixture.outDir, SHEET), 1)).toEqual([[0, 0, 255]]);
    expect(lines().join("\n")).toMatch(/top to bottom:\n {2}1 details$/m);
  });

  it("writes a one-slide sheet beside a single-screen export", async () => {
    const fixture = await bundleFixture();
    const { done, lines } = run(fixture, { flags: { screen: "details" } });

    await expect(done).resolves.toEqual({ exitCode: 0 });

    const name = singleExportFilename({ id: "details", platform: "apple", device: "iphone", locale: "en" }, { id: "6.3" });
    expect(await tileColours(join(fixture.outDir, "contact-sheets", name), 1)).toEqual([[0, 0, 255]]);
    expect(lines().join("\n")).toMatch(/top to bottom:\n {2}1 details$/m);
  });

  it("writes no sheet unless asked, as a terminal export does", async () => {
    const fixture = await bundleFixture();
    const { done, lines } = run(fixture, { contactSheets: false });

    await expect(done).resolves.toEqual({ exitCode: 0 });

    expect(await readdir(fixture.outDir)).not.toContain("contact-sheets");
    expect(lines().join("\n")).not.toContain("Contact sheet");
  });
});
