// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { runExportCommand } from "./export-command.js";
import {
  commandDependencies,
  projectFixture,
  storeSpecsPath,
  unplaceableHighlight,
} from "./export-command-test-support.js";
import type { RenderOptions } from "./render-driver.js";

afterEach(removeTempRoots);

describe("runExportCommand with one broken slide", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  const HERO = "apple/iphone/locale-en/size-6.3/01-hero-6.3.png";
  const DETAILS = "apple/iphone/locale-en/size-6.3/02-details-6.3.png";
  const REASON = "Image missing or unreadable: assets/a.png";

  async function bundleFixture(patch: Record<string, unknown> = {}) {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    const [hero] = project.layouts[0].screens;
    project.layouts[0].screens.push({ ...hero, id: "details", name: "Details", ...patch });
    await writeFile(fixture.path, JSON.stringify(project));
    return { ...fixture, outDir: join(await realpath(fixture.root), "output") };
  }

  /** The real bundle export behind a render session in which the named screens fail. */
  function run(fixture: { path: string; outDir: string }, {
    failing = [], flags = {}, skipFailedScreens = true,
  }: { failing?: string[]; flags?: Record<string, string>; skipFailedScreens?: boolean }) {
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    const renderScreenToPng = vi.fn(async ({ screenId }: RenderOptions) => {
      if (failing.includes(screenId)) throw new Error(REASON);
      return sharp({ create: { width: 1206, height: 2622, channels: 3, background: "#111111" } }).png().toBuffer();
    });
    const lines = () => runtime.log.mock.calls.map(([line]) => line);
    return {
      lines,
      renderScreenToPng,
      done: runExportCommand({ project: fixture.path, out: fixture.outDir, ...flags }, storeSpecsPath, {
        ...runtime.dependencies,
        createRenderBrowserSession: vi.fn(async () => ({ renderScreenToPng, close: vi.fn(async () => undefined) })),
      }, { skipFailedScreens }),
    };
  }

  const exists = (path: string) => readFile(path).then(() => true, () => false);

  it("publishes the good slides, lists the failed one, and reports failure", async () => {
    const fixture = await bundleFixture();
    const { done, lines } = run(fixture, { failing: ["hero"] });

    await expect(done).resolves.toEqual({ exitCode: 1 });

    expect(await exists(join(fixture.outDir, DETAILS))).toBe(true);
    expect(await exists(join(fixture.outDir, HERO))).toBe(false);
    expect(lines()).toContain(`Failed: ${REASON}  [screen=hero size=6.3 locale=en]`);
    expect(lines()).toContain(`Exported 1 screenshots to ${fixture.outDir}`);
    expect(lines().at(-1)).toBe("1 of 2 screenshots could not be exported");
  });

  it("reports success when every slide renders", async () => {
    const fixture = await bundleFixture();
    await expect(run(fixture, {}).done).resolves.toEqual({ exitCode: 0 });
    expect(await exists(join(fixture.outDir, HERO))).toBe(true);
  });

  it.each([
    ["an artboard that cannot scale", { artboard: { width: 500, height: 500 } }, /^Failed: Screen "Details" \(details\) cannot scale to target "6\.3".*\[screen=details size=6\.3 locale=en\]$/],
    ["an unknown store size", { storeTargetId: "nope" }, /^Failed: .*nope.*\[screen=details size=nope locale=en\]$/],
    [
      "a highlight that cannot be placed exactly",
      { elements: [unplaceableHighlight] },
      /^Failed: Screen "Details" \(details\) layer "headline": Highlight cannot be placed exactly: .*\[screen=details size=6\.3 locale=en\]$/,
    ],
  ])("isolates %s found before rendering", async (_name, patch, line) => {
    const fixture = await bundleFixture(patch);
    const { done, lines, renderScreenToPng } = run(fixture, {});

    await expect(done).resolves.toEqual({ exitCode: 1 });

    expect(renderScreenToPng.mock.calls.map(([{ screenId }]) => screenId)).toEqual(["hero"]);
    expect(await exists(join(fixture.outDir, HERO))).toBe(true);
    expect(lines()).toContainEqual(expect.stringMatching(line));
  });

  it("fails and writes nothing when no slide can be written", async () => {
    const fixture = await bundleFixture();
    const rendered = run(fixture, { failing: ["hero", "details"] });
    await expect(rendered.done).rejects.toThrow("No file could be rendered");
    expect(rendered.lines().filter((line) => line.startsWith("Failed: "))).toHaveLength(2);

    const project = JSON.parse(await readFile(fixture.path, "utf8"));
    for (const screen of project.layouts[0].screens) screen.artboard = { width: 500, height: 500 };
    await writeFile(fixture.path, JSON.stringify(project));
    await expect(run(fixture, {}).done).rejects.toThrow("No file could be rendered");

    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses the bundle before rendering when a highlight cannot be placed exactly", async () => {
    const fixture = await bundleFixture({ elements: [unplaceableHighlight] });
    const { done, renderScreenToPng } = run(fixture, { skipFailedScreens: false });
    await expect(done).rejects.toThrow(
      'Screen "Details" (details) layer "headline": Highlight cannot be placed exactly: '
        + "an edge falls inside text of the other writing direction",
    );
    expect(renderScreenToPng).not.toHaveBeenCalled();
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("stays all-or-nothing unless the caller opts in", async () => {
    const fixture = await bundleFixture();
    await expect(run(fixture, { failing: ["details"], skipFailedScreens: false }).done)
      .rejects.toThrow(/Failed to export screen "details" target "6\.3"/);
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each<[string, Record<string, unknown>, string[], Record<string, string>]>([
    ["a render", {}, ["hero"], {}],
    ["a render in a filtered export", {}, ["hero"], { locale: "en" }],
    ["an artboard that cannot scale", { artboard: { width: 500, height: 500 } }, [], {}],
    ["an unknown store size", { storeTargetId: "nope" }, [], {}],
  ])("leaves the fastlane tree as it was when %s fails", async (_name, patch, failing, flags) => {
    const fixture = await bundleFixture(patch);
    const locale = join(fixture.outDir, "fastlane/screenshots/en-US");
    const earlier = ["01_hero_iphone-6.3.png", "09_settings_iphone-6.3.png"];
    await mkdir(locale, { recursive: true });
    for (const name of earlier) await writeFile(join(locale, name), "earlier export");

    const { done, lines } = run(fixture, { failing, flags: { profile: "fastlane", ...flags } });
    await expect(done).rejects.toThrow("1 screenshot failed, so nothing was written or removed: a fastlane tree must be complete");

    expect(lines().filter((line) => line.startsWith("Failed: "))).toHaveLength(1);
    expect((await readdir(locale)).sort()).toEqual(earlier);
    for (const name of earlier) expect(await readFile(join(locale, name), "utf8")).toBe("earlier export");
    expect(await readdir(fixture.outDir)).toEqual(["fastlane"]);
  });

  it("names every slide that failed in a fastlane export", async () => {
    const fixture = await bundleFixture({ artboard: { width: 500, height: 500 } });
    const project = JSON.parse(await readFile(fixture.path, "utf8"));
    project.layouts[0].screens.push({ ...project.layouts[0].screens[0], id: "good", name: "Good" });
    await writeFile(fixture.path, JSON.stringify(project));

    const { done, lines } = run(fixture, { failing: ["hero"], flags: { profile: "fastlane" } });
    await expect(done).rejects.toThrow("2 screenshots failed, so nothing was written or removed");

    expect(lines()).toContainEqual(expect.stringMatching(/^Failed: .*\[screen=details /));
    expect(lines()).toContain(`Failed: ${REASON}  [screen=hero size=6.3 locale=en]`);
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves a failed slide out of the web-share gallery", async () => {
    const fixture = await bundleFixture();
    await expect(run(fixture, { failing: ["hero"], flags: { profile: "web-share" } }).done).resolves.toEqual({ exitCode: 1 });
    const manifest = JSON.parse(await readFile(join(fixture.outDir, "web-share/manifest.json"), "utf8"));
    expect(manifest.generatedAssets).toEqual([`screenshots/${DETAILS}`]);
    expect(await readFile(join(fixture.outDir, "web-share/index.html"), "utf8")).not.toContain("01-hero");
  });

  describe("stale files", () => {
    const FOLDER = "apple/iphone/locale-en/size-6.3";
    const STALE = `${FOLDER}/03-old-6.3.png`;
    const warning = (lines: string[]) => lines.filter((line) => line.startsWith("Warning: "));

    async function staleFixture(names: string[]) {
      const fixture = await bundleFixture();
      for (const name of names) {
        await mkdir(join(fixture.outDir, name, ".."), { recursive: true });
        await writeFile(join(fixture.outDir, name), "earlier");
      }
      return fixture;
    }

    it("lists generated PNGs this export did not write and deletes none", async () => {
      const removedLocale = "android/phone/locale-uk/size-phone-portrait/01-gone-phone-portrait.png";
      const own = [
        `${FOLDER}/notes.png`, `${FOLDER}/03-old-6.9.png`, `${FOLDER}/03-old-6.3.jpg`,
        "apple/iphone/mine/size-6.3/01-x-6.3.png", "apple/phone/locale-en/size-6.3/01-x-6.3.png",
        "photos/01-x-6.3.png", "apple-iphone-6.3-locale-en.hero.png",
      ];
      const fixture = await staleFixture([STALE, removedLocale, ...own]);

      const { done, lines } = run(fixture, {});
      await expect(done).resolves.toEqual({ exitCode: 0 });

      expect(warning(lines())).toEqual([
        `Warning: ${fixture.outDir} has 2 generated PNGs this export did not write; delete them if you no longer need them:\n`
          + `  ${removedLocale}\n  ${STALE}`,
      ]);
      for (const name of [STALE, removedLocale, ...own]) expect(await exists(join(fixture.outDir, name))).toBe(true);
    });

    it("lists the earlier file of a slide that failed", async () => {
      const fixture = await staleFixture([HERO]);
      const { done, lines } = run(fixture, { failing: ["hero"] });
      await done;
      expect(warning(lines())).toEqual([expect.stringContaining(`  ${HERO}`)]);
      expect(await readFile(join(fixture.outDir, HERO), "utf8")).toBe("earlier");
    });

    it("bounds the list", async () => {
      const fixture = await staleFixture(Array.from({ length: 25 }, (_, index) => `${FOLDER}/${index + 10}-old-6.3.png`));
      const { done, lines } = run(fixture, {});
      await done;
      const [message] = warning(lines());
      expect(message).toContain("has 25 generated PNGs");
      expect(message!.split("\n")).toHaveLength(22);
      expect(message).toMatch(/\n {2}and 5 more$/);
    });

    it.each<Record<string, string>>([{ platform: "apple" }, { locale: "en" }, { profile: "web-share" }, { profile: "fastlane" }])(
      "stays quiet for %o, which does not write the whole default tree",
      async (flags) => {
        const fixture = await staleFixture([STALE]);
        const { done, lines } = run(fixture, { flags });
        await done;
        expect(lines().join("\n")).not.toContain("did not write");
      },
    );

    it("does not look through a linked folder", async () => {
      const fixture = await bundleFixture();
      const outside = await makeTempRoot("export-command-stale-outside-");
      await mkdir(join(outside, "locale-uk/size-phone-portrait"), { recursive: true });
      await writeFile(join(outside, "locale-uk/size-phone-portrait/01-x-phone-portrait.png"), "theirs");
      await mkdir(join(fixture.outDir, "android"), { recursive: true });
      await symlink(outside, join(fixture.outDir, "android/phone"));
      const { done, lines } = run(fixture, {});
      await done;
      expect(warning(lines())).toEqual([]);
    });
  });
});
