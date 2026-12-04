// SPDX-License-Identifier: Apache-2.0
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { leadStoreSizeId } from "@screenshot-studio/core/export";
import {
  runExportCommand,
  singleExportFilename,
  type ExportCommandDependencies,
} from "./export-command.js";
import { resolveTarget, writeBundleOutputs } from "./export.js";
import type { RenderOptions } from "./render-driver.js";

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const temporaryRoots: string[] = [];

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function workspace(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

async function projectFixture(): Promise<{ root: string; path: string; bytes: string }> {
  const root = await workspace("export-command-");
  const path = join(root, "app-store-screenshots.json");
  const bytes = `${JSON.stringify({
    meta: { name: "Export", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "launch",
    layouts: [{
      id: "launch", name: "Launch", mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1206, height: 2622 },
        background: { type: "solid", color: "#111111" },
        elements: [],
      }],
    }, {
      id: "feature", name: "Feature", mode: "connected",
      screens: [{
        id: "hero",
        name: "Feature Hero",
        platform: "android",
        device: "phone",
        locale: "uk",
        direction: "ltr",
        artboard: { width: 1080, height: 1920 },
        background: { type: "solid", color: "#222222" },
        elements: [],
      }],
    }],
  })}\n`;
  await writeFile(path, bytes, "utf8");
  return { root, path, bytes };
}

function commandDependencies(
  exportScreenToPng: NonNullable<ExportCommandDependencies["exportScreenToPng"]>,
) {
  const stop = vi.fn(async () => undefined);
  const server = {
    url: "http://localhost:4000",
    exited: new Promise<Error>(() => undefined),
    stop,
  };
  const log = vi.fn<(message: string) => void>();
  return {
    dependencies: {
      startWebServer: vi.fn(async () => server),
      exportScreenToPng,
      log,
    } satisfies ExportCommandDependencies,
    stop,
    log,
  };
}

describe("runExportCommand stable single export", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("pins the rendered revision and safely publishes the final file", async () => {
    const fixture = await projectFixture();
    const outDir = join(fixture.root, "output");
    const render = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>(
      async () => Buffer.from("rendered png"),
    );
    const runtime = commandDependencies(render);

    await runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: outDir,
    }, storeSpecsPath, runtime.dependencies);

    const files = await readdir(outDir);
    expect(files).toHaveLength(1);
    expect(await readFile(join(outDir, files[0]!))).toEqual(Buffer.from("rendered png"));
    expect(render.mock.calls[0]![0].projectRevision).toMatch(/^[a-f0-9]{64}$/);
    expect(render.mock.calls[0]![0].layoutId).toBe("launch");
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.log).toHaveBeenCalledWith(expect.stringMatching(/^Exported .* \(\d+x\d+\)$/));
  });

  it("forwards the browser choice, with --browser winning over SCREENSHOTS_BROWSER", async () => {
    const fixture = await projectFixture();
    const render = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>(
      async () => Buffer.from("rendered png"),
    );
    const run = (flags: Record<string, string>) => runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: join(fixture.root, "output"),
      ...flags,
    }, storeSpecsPath, commandDependencies(render).dependencies);

    vi.stubEnv("SCREENSHOTS_BROWSER", "");
    try {
      await run({});
      vi.stubEnv("SCREENSHOTS_BROWSER", "msedge");
      await run({});
      await run({ browser: "chromium" });
    } finally {
      vi.unstubAllEnvs();
    }

    expect(render.mock.calls.map(([options]) => options.browser)).toEqual(["chromium", "msedge", "chromium"]);
  });

  it("names the system browser in the export summary", async () => {
    const fixture = await projectFixture();
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("rendered png")));
    await runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: join(fixture.root, "output"),
      browser: "chrome",
    }, storeSpecsPath, runtime.dependencies);
    expect(runtime.log).toHaveBeenCalledWith(expect.stringMatching(/^Exported .* \(\d+x\d+\) with Google Chrome \(system browser\)$/));
  });

  it("opens the bundle render session with the chosen browser", async () => {
    const fixture = await projectFixture();
    const runtime = commandDependencies(vi.fn());
    const session = { renderScreenToPng: vi.fn(), close: vi.fn(async () => undefined) };
    const createRenderBrowserSession = vi.fn(async (_options?: unknown) => session);

    await runExportCommand({
      project: fixture.path,
      out: join(fixture.root, "output"),
      layout: "feature",
      platform: "android",
      browser: "msedge",
    }, storeSpecsPath, {
      ...runtime.dependencies,
      exportBundle: vi.fn(async () => join(fixture.root, "output", "bundle.zip")),
      createRenderBrowserSession,
    });

    expect(createRenderBrowserSession).toHaveBeenCalledWith({ browser: "msedge" });
    expect(session.close).toHaveBeenCalledOnce();
  });

  it("resolves an explicit layout name before selecting a same-id screen", async () => {
    const fixture = await projectFixture();
    const render = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>(
      async () => Buffer.from("feature png"),
    );
    const runtime = commandDependencies(render);

    await runExportCommand({
      project: fixture.path,
      layout: "Feature",
      screen: "hero",
      out: join(fixture.root, "feature-output"),
    }, storeSpecsPath, runtime.dependencies);

    expect(render.mock.calls[0]![0]).toMatchObject({ layoutId: "feature", screenId: "hero" });
  });

  it("does not publish when the project changes during render", async () => {
    const fixture = await projectFixture();
    const outDir = join(fixture.root, "output");
    const render = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>(
      async () => {
        await writeFile(fixture.path, fixture.bytes.replace("Export", "Changed"), "utf8");
        return Buffer.from("stale png");
      },
    );
    const runtime = commandDependencies(render);

    await expect(runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: outDir,
    }, storeSpecsPath, runtime.dependencies)).rejects.toThrow(/revision.*changed/i);

    await expect(readdir(outDir)).rejects.toMatchObject({ code: "ENOENT" });
    expect(runtime.stop).toHaveBeenCalledOnce();
  });

  it("refuses to replace a symbolic-link output leaf", async () => {
    const fixture = await projectFixture();
    const outDir = join(fixture.root, "output");
    const sentinel = join(fixture.root, "sentinel.png");
    const target = await resolveTarget(
      storeSpecsPath,
      "apple",
      "iphone",
      leadStoreSizeId("apple", "iphone"),
    );
    const filename = singleExportFilename({ id: "hero", platform: "apple", device: "iphone", locale: "en" }, target);
    await mkdir(outDir);
    await writeFile(sentinel, "sentinel");
    await symlink(sentinel, join(outDir, filename));
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("rendered png")));

    await expect(runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: outDir,
    }, storeSpecsPath, runtime.dependencies)).rejects.toThrow(/symbolic link.*destination/i);

    expect(await readFile(sentinel, "utf8")).toBe("sentinel");
    expect(runtime.stop).toHaveBeenCalledOnce();
  });

  it("follows a symbolic link given explicitly as --out", async () => {
    const fixture = await projectFixture();
    const target = join(fixture.root, "target");
    const linkedOut = join(fixture.root, "linked-out");
    await mkdir(target);
    await symlink(target, linkedOut);
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("rendered png")));

    await runExportCommand({
      project: fixture.path,
      screen: "hero",
      out: linkedOut,
    }, storeSpecsPath, runtime.dependencies);

    expect(await readdir(target)).toHaveLength(1);
  });

  it("refuses a symbolic-link default export directory", async () => {
    const fixture = await projectFixture();
    const outside = await workspace("export-command-outside-");
    await symlink(outside, join(fixture.root, "export"));
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("rendered png")));

    await expect(runExportCommand({
      project: fixture.path,
      screen: "hero",
    }, storeSpecsPath, runtime.dependencies)).rejects.toThrow(/symbolic link.*root/i);

    expect(await readdir(outside)).toEqual([]);
  });
});

describe("runExportCommand single-screen failures", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  async function variantFixture() {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    const [hero] = project.layouts[0].screens;
    project.layouts[0].screens.push({ ...hero, id: "hero-69", variantOf: "hero", storeTargetId: "6.9", artboard: { width: 1320, height: 2868 } });
    await writeFile(fixture.path, JSON.stringify(project));
    return { ...fixture, outDir: join(fixture.root, "output") };
  }

  it("points a size the screen cannot scale to at the variant screen of that size", async () => {
    const fixture = await variantFixture();
    const render = vi.fn(async () => Buffer.from("rendered png"));
    const run = (size: string) => runExportCommand(
      { project: fixture.path, screen: "hero", size, out: fixture.outDir },
      storeSpecsPath,
      commandDependencies(render).dependencies,
    );

    await expect(run("6.9")).rejects.toThrow(/\(hero\) cannot scale to target "6\.9".*use --screen hero-69$/);
    const withoutVariant = await run("6.5").catch((error: Error) => error.message);
    expect(withoutVariant).toContain('cannot scale to target "6.5"');
    expect(withoutVariant).not.toContain("use --screen");
    expect(render).not.toHaveBeenCalled();
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("writes nothing when the screen fails to render", async () => {
    const fixture = await variantFixture();
    const runtime = commandDependencies(vi.fn(async () => { throw new Error("Image missing or unreadable: assets/a.png"); }));

    await expect(runExportCommand({ project: fixture.path, screen: "hero", out: fixture.outDir }, storeSpecsPath, runtime.dependencies))
      .rejects.toThrow("Image missing or unreadable: assets/a.png");
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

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
      const outside = await workspace("export-command-stale-outside-");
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

describe("runExportCommand fastlane profile", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("renders only fastlane upload slots at fastlane paths and reports skipped families", async () => {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    project.layouts[0].screens.push({
      ...project.layouts[0].screens[0],
      id: "web",
      name: "Web",
      platform: "web",
      device: "mobile",
      artboard: { width: 390, height: 844 },
    });
    await writeFile(fixture.path, `${JSON.stringify(project)}\n`, "utf8");
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>(
      async () => join(fixture.root, "export", "app-store-screenshots-bundle.zip"),
    );
    const close = vi.fn(async () => undefined);

    await runExportCommand({ project: fixture.path, profile: "fastlane" }, storeSpecsPath, {
      ...runtime.dependencies,
      exportBundle,
      createRenderBrowserSession: vi.fn(async () => ({ close })) as never,
    });

    const call = exportBundle.mock.calls[0]![0];
    expect(call.profile).toBe("store-bundle");
    expect(call.entries.map(({ relativePath }) => relativePath)).toEqual([
      "fastlane/screenshots/en-US/01_hero_iphone-6.3.png",
    ]);
    expect(runtime.log).toHaveBeenCalledWith("Skipped 1 screenshot fastlane does not upload: web/mobile (1)");
    expect(runtime.log).toHaveBeenCalledWith(expect.stringMatching(/^Exported 1 screenshots/));
  });

  it("rejects an ambiguous locale before rendering", async () => {
    const fixture = await projectFixture();
    await writeFile(fixture.path, fixture.bytes.replace('"locale":"en"', '"locale":"pt"'), "utf8");
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>();

    await expect(runExportCommand({ project: fixture.path, profile: "fastlane" }, storeSpecsPath, {
      ...runtime.dependencies,
      exportBundle,
      createRenderBrowserSession: vi.fn(async () => ({ close: vi.fn(async () => undefined) })) as never,
    })).rejects.toThrow(/Locale "pt" matches several App Store Connect locales/);
    expect(exportBundle).not.toHaveBeenCalled();
  });

  it("fails when no selected screen has a fastlane upload slot", async () => {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    Object.assign(project.layouts[0].screens[0], {
      platform: "web", device: "mobile", artboard: { width: 390, height: 844 },
    });
    await writeFile(fixture.path, `${JSON.stringify(project)}\n`, "utf8");
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>();

    await expect(runExportCommand({ project: fixture.path, profile: "fastlane" }, storeSpecsPath, {
      ...runtime.dependencies,
      exportBundle,
      createRenderBrowserSession: vi.fn(async () => ({ close: vi.fn(async () => undefined) })) as never,
    })).rejects.toThrow("No selected screen has a fastlane upload slot");
    expect(exportBundle).not.toHaveBeenCalled();
    expect(runtime.log).toHaveBeenCalledWith("Skipped 1 screenshot fastlane does not upload: web/mobile (1)");
  });

  it("requires a bundle export", async () => {
    const fixture = await projectFixture();
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    await expect(runExportCommand({ project: fixture.path, profile: "fastlane", screen: "hero" }, storeSpecsPath, runtime.dependencies))
      .rejects.toThrow("--profile fastlane requires a bundle export, not --screen");
  });
});

describe("runExportCommand fastlane stale files", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  const CURRENT = "fastlane/screenshots/en-US/01_hero_iphone-6.3.png";
  const STALE = "fastlane/screenshots/en-US/06_settings_iphone-6.3.png";
  const FILTER_WARNING = "Warning: a filtered fastlane export removes nothing, so stale files may remain";

  async function fastlaneFixture() {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    await writeFile(fixture.path, `${JSON.stringify(project)}\n`, "utf8");
    const outDir = join(fixture.root, "output");
    await mkdir(join(outDir, "fastlane/screenshots/en-US"), { recursive: true });
    await writeFile(join(outDir, STALE), "stale");
    return { ...fixture, outDir };
  }

  /** Stands in for rendering and keeps the real publisher behind the real publication guard. */
  const publishRendered: NonNullable<ExportCommandDependencies["exportBundle"]> = async ({
    outDir,
    entries,
    publicationGuard,
  }) => publicationGuard(() => writeBundleOutputs({
    outDir,
    entries: entries.map((entry) => ({ entry, png: Buffer.from("rendered png") })),
  }));

  function run(
    project: string,
    flags: Record<string, string>,
    exportBundle: NonNullable<ExportCommandDependencies["exportBundle"]> = publishRendered,
  ) {
    const runtime = commandDependencies(vi.fn(async () => Buffer.from("unused")));
    return {
      log: runtime.log,
      done: runExportCommand({ project, profile: "fastlane", ...flags }, storeSpecsPath, {
        ...runtime.dependencies,
        exportBundle,
        createRenderBrowserSession: vi.fn(async () => ({ close: vi.fn(async () => undefined) })) as never,
      }),
    };
  }

  it("removes stale generated files after publishing a complete export", async () => {
    const fixture = await fastlaneFixture();

    const { done, log } = run(fixture.path, { out: fixture.outDir });
    await done;

    expect(await readFile(join(fixture.outDir, CURRENT), "utf8")).toBe("rendered png");
    expect(await readdir(join(fixture.outDir, "fastlane/screenshots/en-US"))).toEqual([basename(CURRENT)]);
    expect(log).toHaveBeenCalledWith(`Removed stale ${join(await realpath(fixture.outDir), STALE)}`);
    expect(log).not.toHaveBeenCalledWith(FILTER_WARNING);
  });

  it.each<Record<string, string>>([
    { platform: "apple" },
    { device: "iphone" },
    { locale: "en" },
  ])("removes nothing and warns once for the filtered export %o", async (filter) => {
    const fixture = await fastlaneFixture();

    const { done, log } = run(fixture.path, { out: fixture.outDir, ...filter });
    await done;

    expect(await readFile(join(fixture.outDir, CURRENT), "utf8")).toBe("rendered png");
    expect(await readFile(join(fixture.outDir, STALE), "utf8")).toBe("stale");
    expect(log.mock.calls.filter(([message]) => message === FILTER_WARNING)).toHaveLength(1);
    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/^Removed stale/));
  });

  it("holds the export lease until the prune finishes", async () => {
    const fixture = await fastlaneFixture();

    // Returning mid-publication is what a render-host exit race does to the caller.
    const { done } = run(fixture.path, { out: fixture.outDir }, async (options) => {
      await new Promise<void>((crossedGuard) => {
        void publishRendered({
          ...options,
          publicationGuard: (publish) => options.publicationGuard(() => {
            crossedGuard();
            return publish();
          }),
        });
      });
      return join(fixture.outDir, "app-store-screenshots-bundle.zip");
    });
    await done;

    expect(await readdir(join(fixture.outDir, "fastlane/screenshots/en-US"))).toEqual([basename(CURRENT)]);
  });

  it("removes nothing when publishing the new set fails", async () => {
    const fixture = await fastlaneFixture();
    await symlink(join(fixture.root, "elsewhere.png"), join(fixture.outDir, CURRENT));

    const { done, log } = run(fixture.path, { out: fixture.outDir });
    await expect(done).rejects.toThrow(/symbolic link/i);

    expect(await readFile(join(fixture.outDir, STALE), "utf8")).toBe("stale");
    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/^Removed stale/));
  });

  it("removes nothing when the project changes before publication", async () => {
    const fixture = await fastlaneFixture();

    const { done } = run(fixture.path, { out: fixture.outDir }, async (options) => {
      await writeFile(fixture.path, `${await readFile(fixture.path, "utf8")}\n`, "utf8");
      return publishRendered(options);
    });
    await expect(done).rejects.toThrow("Project revision changed before export publication");

    expect(await readFile(join(fixture.outDir, STALE), "utf8")).toBe("stale");
  });
});
