// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { leadStoreSizeId } from "@screenshot-studio/core/export";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  runExportCommand,
  singleExportFilename,
  type ExportCommandDependencies,
} from "./export-command.js";
import {
  commandDependencies,
  projectFixture,
  storeSpecsPath,
  unplaceableHighlight,
} from "./export-command-test-support.js";
import { resolveTarget } from "./export.js";

afterEach(removeTempRoots);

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
    const outside = await makeTempRoot("export-command-outside-");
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

  it("refuses a highlight the renderer cannot place exactly before rendering", async () => {
    const fixture = await projectFixture();
    const project = JSON.parse(fixture.bytes);
    project.layouts[0].screens[0].elements = [unplaceableHighlight];
    await writeFile(fixture.path, JSON.stringify(project));
    const render = vi.fn(async () => Buffer.from("rendered png"));
    const outDir = join(fixture.root, "output");

    await expect(runExportCommand({ project: fixture.path, screen: "hero", out: outDir }, storeSpecsPath, commandDependencies(render).dependencies))
      .rejects.toThrow('Screen "Hero" (hero) layer "headline": Highlight cannot be placed exactly');
    expect(render).not.toHaveBeenCalled();
    await expect(readdir(outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("writes nothing when the screen fails to render", async () => {
    const fixture = await variantFixture();
    const runtime = commandDependencies(vi.fn(async () => { throw new Error("Image missing or unreadable: assets/a.png"); }));

    await expect(runExportCommand({ project: fixture.path, screen: "hero", out: fixture.outDir }, storeSpecsPath, runtime.dependencies))
      .rejects.toThrow("Image missing or unreadable: assets/a.png");
    await expect(readdir(fixture.outDir)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
