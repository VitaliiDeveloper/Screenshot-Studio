// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createImageElement, createTextElement } from "@screenshot-studio/core/model";
import type { ProjectIssue } from "@screenshot-studio/core/validation";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { runCheckCommand, type CheckCommandDependencies, type CheckReport } from "./check-command.js";
import { dispatchCommand } from "./command-dispatch.js";
import { runElementCommand } from "./element-commands.js";
import { runScreenCommand } from "./screen-commands.js";

const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));

afterEach(async () => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
  await removeTempRoots();
});

function screen(id: string, name: string, locale: string, elements: unknown[] = [], overrides: object = {}) {
  return {
    id,
    name,
    platform: "apple",
    device: "iphone",
    locale,
    direction: "ltr",
    artboard: { width: 1206, height: 2622 },
    background: { type: "solid", color: "#ffffff" },
    elements,
    ...overrides,
  };
}

async function projectWith(screens: unknown[], extra: object = {}): Promise<string> {
  const root = await makeTempRoot("check-command-");
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "assets", "present.png"), "png");
  const path = join(root, "app-store-screenshots.json");
  await writeFile(path, JSON.stringify({
    meta: { name: "Check", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "isolated", screens }],
    ...extra,
  }));
  return path;
}

/** en has Hero and Details; de lacks Details; Details shows an image that is not in the folder. */
function brokenProject(): Promise<string> {
  return projectWith([
    screen("hero", "Hero", "en", [{ ...createImageElement({ assetUrl: "assets/present.png" }), id: "kept" }]),
    screen("details", "Details", "en", [{ ...createImageElement({ assetUrl: "assets/lost.png" }), id: "lost" }]),
    screen("hero-de", "Hero", "de"),
  ]);
}

function noBrowser(): CheckCommandDependencies {
  return {
    startWebServer: vi.fn(async () => { throw new Error("fast check started a server"); }),
    collectRenderedLayoutIssues: vi.fn(async () => { throw new Error("fast check launched a browser"); }),
  };
}

function parse(output: string): CheckReport {
  return JSON.parse(output) as CheckReport;
}

describe("screenshots check", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("fails on a missing image and a screen missing in a locale without a browser", async () => {
    const project = await brokenProject();
    const dependencies = noBrowser();

    const result = await runCheckCommand({ project }, storeSpecsPath, dependencies);

    expect(result.exitCode).toBe(1);
    expect(result.output.split("\n")).toEqual([
      "Layout default \"Default\"",
      "blocker  missing-locale-screen  Screen \"Details\" missing in locale de  [screen=details size=6.3 locale=de]",
      "blocker  missing-image  Image missing from the project folder: assets/lost.png  [screen=details size=6.3 locale=en element=lost]",
      "2 blockers (text overflow not measured; run with --render)",
    ]);
    expect(dependencies.startWebServer).not.toHaveBeenCalled();
    expect(dependencies.collectRenderedLayoutIssues).not.toHaveBeenCalled();
  });

  it("emits a stable JSON report", async () => {
    const result = await runCheckCommand({ project: await brokenProject(), json: "true" }, storeSpecsPath, noBrowser());

    expect(parse(result.output)).toMatchInlineSnapshot(`
      {
        "counts": {
          "blockers": 2,
          "warnings": 0,
        },
        "issues": [
          {
            "elementId": null,
            "id": "missing-locale-screen:de:details",
            "kind": "missing-locale-screen",
            "layoutId": "default",
            "level": "blocker",
            "locale": "de",
            "message": "Screen "Details" missing in locale de",
            "screenId": "details",
            "size": "6.3",
          },
          {
            "elementId": "lost",
            "id": "missing-image:details:lost",
            "kind": "missing-image",
            "layoutId": "default",
            "level": "blocker",
            "locale": "en",
            "message": "Image missing from the project folder: assets/lost.png",
            "screenId": "details",
            "size": "6.3",
          },
        ],
        "layoutId": "default",
        "layoutName": "Default",
        "ok": false,
        "strict": false,
        "textMeasured": false,
      }
    `);
  });

  it("reports an image the asset route does not serve as missing", async () => {
    const project = await projectWith([
      screen("hero", "Hero", "en", [{ ...createImageElement({ assetUrl: "assets/anim.gif" }), id: "gif" }]),
    ]);
    await writeFile(join(dirname(project), "assets", "anim.gif"), "gif");

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(parse(result.output).issues.map((issue) => issue.id)).toEqual(["missing-image:hero:gif"]);
  });

  it("passes warnings unless --strict is set", async () => {
    const tablet = (id: string) => screen(id, id, "en", [], {
      platform: "android",
      device: "tablet-7",
      artboard: { width: 1440, height: 2560 },
    });
    const project = await projectWith([tablet("one"), tablet("two")]);

    const lenient = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());
    const strict = await runCheckCommand({ project, json: "true", strict: "true" }, storeSpecsPath, noBrowser());

    expect(lenient.exitCode).toBe(0);
    expect(parse(lenient.output).issues.map((issue) => [issue.kind, issue.level])).toEqual([
      ["android-tablet-screen-count", "warning"],
    ]);
    expect(strict.exitCode).toBe(1);
    expect(parse(strict.output)).toMatchObject({ ok: false, strict: true, counts: { blockers: 0, warnings: 1 } });
  });

  it("warns about CJK copy in a built-in font with the commands that register a script font", async () => {
    const headline = { ...createTextElement({}), id: "headline", content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 800 };
    const project = await projectWith([screen("hero-ja", "Hero", "ja", [headline])]);

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(result.exitCode).toBe(0);
    expect(parse(result.output).issues).toEqual([expect.objectContaining({
      kind: "missing-glyphs",
      level: "warning",
      message: "Studio Display · ExtraBold has no glyphs for \"今日の予定\" (CJK ideographs, Japanese kana), which would render in a "
        + "machine-dependent system font; register Noto Sans JP for this locale: screenshots font add --google \"Noto Sans JP\" "
        + "--weight 800, then screenshots font apply \"Noto Sans JP\" --locale ja",
      screenId: "hero-ja",
      locale: "ja",
      elementId: "headline",
    })]);
  });

  it("asks only to apply the script font when the project already registers it", async () => {
    const headline = { ...createTextElement({}), id: "headline", content: "今日の予定", fontFamily: "Screenshot Studio Display", weight: 800 };
    const project = await projectWith([screen("hero-ja", "Hero", "ja", [headline])], {
      fonts: [{ family: "Noto Sans JP", source: "google", path: "assets/fonts/noto-sans-jp-400.ttf", weight: 400 }],
    });

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(parse(result.output).issues.filter((issue) => issue.kind === "missing-glyphs")).toEqual([expect.objectContaining({
      message: "Studio Display · ExtraBold has no glyphs for \"今日の予定\" (CJK ideographs, Japanese kana), which would render in a "
        + "machine-dependent system font; set this text in Noto Sans JP: screenshots font apply \"Noto Sans JP\" --locale ja",
    })]);
  });

  it("warns when a re-added Sync sizes screen gets layers on its primary size only", async () => {
    const title = { ...createTextElement({}), id: "title" };
    const slot = (id: string) => [
      screen(id, id, "en", [{ ...title, id: `${id}-title` }]),
      screen(`${id}-69`, id, "en", [{ ...title, id: `${id}-69-title` }], {
        variantOf: id, storeTargetId: "6.9", artboard: { width: 1320, height: 2868 },
      }),
    ];
    const project = await projectWith([], {
      layouts: [{
        id: "default",
        name: "Default",
        mode: "isolated",
        screenSetPolicies: [{ platform: "apple", device: "iphone", locale: "en", mode: "synchronized" }],
        screens: [...slot("one"), ...slot("two")],
      }],
    });
    const runScreen = (args: string[], flags: Record<string, string> = {}) =>
      runScreenCommand(project, storeSpecsPath, args, flags);

    await runScreen(["rm", "two"], { cascade: "true" });
    await runScreen(["add"], { platform: "apple", device: "iphone", locale: "en", id: "two", name: "Two" });
    await runElementCommand(project, ["add", "two"], { type: "text", json: "{\"content\":\"Hi\"}" });
    const result = await runCheckCommand({ project, json: "true", strict: "true" }, storeSpecsPath, noBrowser());

    expect(result.exitCode).toBe(1);
    expect(parse(result.output).issues).toEqual([expect.objectContaining({
      kind: "empty-variant",
      level: "warning",
      message: "Screen has no visible layers, but its primary screen \"Two\" (two) does; fill it with screenshots screen fill-sizes two",
      size: "6.9",
      locale: "en",
      elementId: null,
    })]);

    const variantId = parse(result.output).issues[0]!.screenId!;
    await expect(runScreen(["fill-sizes", "two"])).resolves.toBe(`Filled ${variantId} (6.9) from two`);
    await expect(runScreen(["fill-sizes", "two"])).resolves.toBe(`Skipped ${variantId} (6.9): it already has layers`);
    const fixed = await runCheckCommand({ project, json: "true", strict: "true" }, storeSpecsPath, noBrowser());
    expect(parse(fixed.output)).toMatchObject({ ok: true, issues: [] });
  });

  it("blocks a highlight the shared renderer cannot place, with its own message", async () => {
    const content = "השווה את iPhone 15 Pro לדגמים";
    const start = content.indexOf("15 Pro");
    const project = await projectWith([screen("hero", "Hero", "he", [{
      ...createTextElement({}),
      id: "title",
      content,
      fragments: [{ start, end: start + "15 Pro".length, color: "#FFD60A" }],
    }], { direction: "rtl" })]);
    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(result.exitCode).toBe(1);
    expect(parse(result.output).issues).toEqual([expect.objectContaining({
      kind: "fragment-placement",
      level: "blocker",
      message: "Highlight cannot be placed exactly: an edge falls inside text of the other writing direction",
      screenId: "hero",
      elementId: "title",
    })]);
  });

  it("warns about a translation without its base layer's highlights and points at --markup", async () => {
    const highlighted = { ...createTextElement({}), id: "title", content: "Track every run", fragments: [{ start: 12, end: 15, color: "#FFD60A" }] };
    const screens = [
      screen("hero", "Hero", "en", [highlighted]),
      screen("hero-de", "Hero", "de", [{ ...createTextElement({}), id: "de-title", content: "Jeden Lauf verfolgen" }]),
    ];
    const project = await projectWith([], {
      layouts: [
        { id: "default", name: "Default", mode: "isolated", screens: [screen("plain", "Plain", "en")] },
        { id: "launch", name: "Launch", mode: "isolated", screens },
      ],
    });
    const result = await runCheckCommand({ project, layout: "launch", json: "true" }, storeSpecsPath, noBrowser());

    expect(parse(result.output).issues).toEqual([expect.objectContaining({
      kind: "missing-highlights",
      level: "warning",
      message: "Text has no highlights, but the en text it pairs with has 1 highlight; set them with screenshots element text hero-de de-title --layout launch --markup -- '<text, highlighted words in brackets>'",
      layoutId: "launch",
      screenId: "hero-de",
      locale: "de",
      elementId: "de-title",
    })]);

    // The hinted command, with the placeholder filled in, clears the warning in the base layer's colour.
    await expect(runElementCommand(project, ["text", "hero-de", "de-title", "Jeden [Lauf] verfolgen"], { markup: "true" }))
      .rejects.toThrow(/--layout/);
    await runElementCommand(project, ["text", "hero-de", "de-title", "Jeden [Lauf] verfolgen"], { layout: "launch", markup: "true" });
    const saved = JSON.parse(await readFile(project, "utf8"));
    expect(saved.layouts[1].screens[1].elements[0].fragments).toEqual([{ start: 6, end: 10, color: "#FFD60A" }]);
    const after = await runCheckCommand({ project, layout: "launch", json: "true" }, storeSpecsPath, noBrowser());
    expect(parse(after.output).issues).toEqual([]);
  });

  it("reports export preflight per screen: unknown sizes, unscalable artboards, fonts", async () => {
    const project = await projectWith([
      screen("hero", "Hero", "en", [{ ...createTextElement({}), id: "title", fontFamily: "Missing Sans" }]),
      screen("odd", "Odd", "en", [], { artboard: { width: 1000, height: 1000 } }),
      screen("ghost", "Ghost", "en", [], { storeTargetId: "no-such-size" }),
    ], { fonts: [{ family: "Gone", source: "uploaded", path: "assets/fonts/gone.ttf", weight: 400 }] });

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(result.exitCode).toBe(1);
    expect(parse(result.output).issues.map((issue) => [issue.kind, issue.screenId, issue.size])).toEqual([
      ["unresolved-font", null, null],
      ["missing-font-file", null, null],
      ["artboard-size", "odd", "6.3"],
      ["unknown-size", "ghost", "no-such-size"],
    ]);
  });

  it("lists the built-in weights only when the unresolved font is a built-in family", async () => {
    const project = await projectWith([screen("hero", "Hero", "en", [
      { ...createTextElement({}), id: "title", fontFamily: "Screenshot Studio Sans", weight: 700 },
      { ...createTextElement({}), id: "body", fontFamily: "Missing Sans", weight: 400 },
    ])]);

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(parse(result.output).issues.map((issue) => issue.message)).toEqual([
      "Font \"Screenshot Studio Sans\" 700 is not registered; add it in the Fonts dialog or with screenshots font add. Built in without font add: \"Screenshot Studio Sans\" 400; \"Screenshot Studio Display\" 400, 600, 800; \"Screenshot Studio Serif\" 800; \"Screenshot Studio Condensed\" 800; \"Screenshot Studio Rounded\" 800",
      "Font \"Missing Sans\" 400 is not registered; add it in the Fonts dialog or with screenshots font add",
    ]);
  });

  it("reports an invalid project as a blocker instead of throwing", async () => {
    const project = await projectWith([screen("hero", "Hero", "en", [], { unknownField: true })]);

    const result = await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser());

    expect(result.exitCode).toBe(1);
    expect(parse(result.output).issues).toEqual([expect.objectContaining({ kind: "invalid-project", level: "blocker" })]);
  });

  it("uses the render host's engine issues in place of the fast ones under --render", async () => {
    const project = await brokenProject();
    const rendered: ProjectIssue[] = [
      { kind: "missing-image", id: "missing-image:details:lost", level: "blocker", layoutId: "default", screenId: "details", elementId: "lost", assetUrl: "assets/lost.png" },
      { kind: "text-overflow", id: "text-overflow:hero:kept", level: "warning", layoutId: "default", screenId: "hero", elementId: "kept" },
    ];
    const stop = vi.fn(async () => undefined);
    const collect = vi.fn(async () => rendered);
    const dependencies: CheckCommandDependencies = {
      startWebServer: vi.fn(async () => ({ url: "http://render.test", stop, exited: new Promise<never>(() => {}) })) as never,
      collectRenderedLayoutIssues: collect,
    };

    const result = await runCheckCommand({ project, json: "true", render: "true" }, storeSpecsPath, dependencies);

    expect(collect).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: "http://render.test", layoutId: "default" }));
    expect(stop).toHaveBeenCalledOnce();
    expect(parse(result.output)).toMatchObject({ textMeasured: true, counts: { blockers: 1, warnings: 1 } });
    expect(parse(result.output).issues.map((issue) => issue.id)).toEqual(rendered.map((issue) => issue.id));
  });

  it("skips text measurement while project fonts are broken", async () => {
    const project = await projectWith([screen("hero", "Hero", "en")], {
      fonts: [{ family: "Gone", source: "uploaded", path: "assets/fonts/gone.ttf", weight: 400 }],
    });
    const dependencies = noBrowser();

    const result = await runCheckCommand({ project, render: "true" }, storeSpecsPath, dependencies);

    expect(result.output).toContain("Text overflow was not measured: fix the font blockers first.");
    expect(dependencies.collectRenderedLayoutIssues).not.toHaveBeenCalled();
    const json = await runCheckCommand({ project, render: "true", json: "true" }, storeSpecsPath, dependencies);
    expect(parse(json.output)).toMatchObject({ textMeasured: false, ok: false });
  });

  it("fails on the same per-screen inputs as export: unsafe paths, and counts unscalable tablets", async () => {
    const tablet = (id: string, artboard = { width: 1440, height: 2560 }) =>
      screen(id, id, "en", [], { platform: "android", device: "tablet-7", artboard });
    const tablets = await projectWith([tablet("one"), tablet("odd", { width: 1000, height: 1000 })]);
    const longLocale = await projectWith([screen("long", "Long", "x".repeat(200))]);

    const report = parse((await runCheckCommand({ project: tablets, json: "true" }, storeSpecsPath, noBrowser())).output);
    const unsafe = parse((await runCheckCommand({ project: longLocale, json: "true" }, storeSpecsPath, noBrowser())).output);

    expect(report.issues.map((issue) => [issue.kind, issue.screenId])).toEqual([
      ["artboard-size", "odd"],
      ["android-tablet-screen-count", null],
    ]);
    expect(report.issues[1]!.message).toContain("has 2 screens");
    expect(unsafe.issues.map((issue) => [issue.kind, issue.screenId])).toEqual([["export-path", "long"]]);
  });

  it("checks the layout named by --layout and rejects an unknown one", async () => {
    const project = await projectWith([], {
      layouts: [
        { id: "default", name: "Default", mode: "isolated", screens: [screen("hero", "Hero", "en")] },
        {
          id: "campaign",
          name: "Campaign",
          mode: "isolated",
          screens: [screen("promo", "Promo", "en", [{ ...createImageElement({ assetUrl: "assets/lost.png" }), id: "lost" }])],
        },
      ],
    });

    const fallback = parse((await runCheckCommand({ project, json: "true" }, storeSpecsPath, noBrowser())).output);
    const campaign = parse((await runCheckCommand({ project, json: "true", layout: "campaign" }, storeSpecsPath, noBrowser())).output);

    expect(fallback).toMatchObject({ layoutId: "default", ok: true });
    expect(campaign).toMatchObject({ layoutId: "campaign", ok: false });
    expect(campaign.issues.map((issue) => issue.id)).toEqual(["missing-image:promo:lost"]);
    await expect(runCheckCommand({ project, layout: "nope" }, storeSpecsPath, noBrowser())).rejects.toThrow(/nope/);
  });
});

describe("check dispatch", () => {
  const missingBrowsers = (overrides: object = {}) => ({
    interactive: false,
    playwrightVersion: "9.9.9",
    detect: vi.fn(() => ({ missing: true as const, cacheDir: "/cache/ms-playwright" })),
    install: vi.fn(async () => undefined),
    confirm: vi.fn(async () => true),
    findSystemBrowser: vi.fn(async () => undefined),
    ask: vi.fn(async () => ""),
    log: vi.fn(),
    ...overrides,
  });

  it("never probes browsers for the fast check and sets the exit code", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const browserSetup = missingBrowsers();

    await dispatchCommand("check", ["--project", await brokenProject()], { storeSpecsPath, browserSetup });

    expect(browserSetup.detect).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
  });

  it("fails --render without Chromium exactly like export", async () => {
    const project = await brokenProject();
    const exportFailure = dispatchCommand("export", ["--project", project], { storeSpecsPath, browserSetup: missingBrowsers() });
    const checkFailure = dispatchCommand("check", ["--project", project, "--render"], { storeSpecsPath, browserSetup: missingBrowsers() });

    const exportError = await exportFailure.catch((error: Error) => error.message);
    expect(exportError).toContain("Chromium");
    await expect(checkFailure).rejects.toThrow(exportError as string);
  });
});
