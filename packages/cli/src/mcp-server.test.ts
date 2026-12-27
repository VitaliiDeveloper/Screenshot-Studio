// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot } from "@screenshot-studio/core/test-support";
import type { ExportCommandDependencies } from "./export-command.js";
import { call, cleanupMcpTests, connect, pngBytes, projectFolder, saved, screen, SHOT, storeSpecsPath, text, textOf } from "./mcp-test-support.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupMcpTests();
});

const EDIT_TOOLS = [
  "rename_project", "rename_screen",
  "set_element_text", "update_element", "add_element", "remove_element", "add_screen", "remove_screen",
  "reorder_screen", "set_screen_background", "copy_screen_to_locale", "add_locale", "set_locale_direction",
  "remove_locale", "apply_theme", "add_template", "set_publishing_ids", "add_bezel", "add_screen_size",
  "remove_screen_size", "sync_screen_sizes", "fill_screen_sizes", "add_layout", "duplicate_layout", "rename_layout",
  "set_layout_mode", "prefer_layout", "remove_layout", "import_asset", "add_font_file", "add_google_font", "apply_font",
  "export_copy", "import_copy", "export_translation", "import_translation",
];
const READ_TOOLS = [
  "inspect_project", "check_project", "list_issues", "get_screen", "list_elements", "get_element",
  "list_themes", "list_templates", "get_project_schema", "translation_status", "get_guide",
];
/** Fetches font bytes from Google Fonts; every other tool touches only local files. */
const OPEN_WORLD_TOOLS = ["add_google_font"];

describe("get_guide", () => {
  it.each([true, false])("serves the shipped guides and names only available tools (readOnly: %s)", async (readOnly) => {
    const elsewhere = await makeTempRoot("mcp-specs-");
    await cp(storeSpecsPath, join(elsewhere, "store-specs.json"));
    const client = await connect({ readOnly, storeSpecsPath: join(elsewhere, "store-specs.json") });
    expect(client.getInstructions()).toMatch(/get_guide/);
    expect(client.getInstructions()!.length).toBeLessThan(2048);
    const { tools } = await client.listTools();
    const known = new Set(tools.map((tool) => tool.name));
    for (const guide of ["art-direction", "critic", "translation"]) {
      const result = await call(client, "get_guide", { guide });
      const [preamble, body] = (result as CallToolResult).content.map((part) => (part as { text: string }).text);
      const file = new URL(`../../../skills/screenshot-studio/references/${guide}.md`, import.meta.url);
      expect(body).toBe(await readFile(file, "utf8"));
      const guidance = [client.getInstructions(), preamble].join("\n");
      const named = [...guidance.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map(([name]) => name);
      expect(named).toContain("inspect_project");
      expect(named.includes("export_screenshots")).toBe(!readOnly);
      expect(named.filter((name) => !known.has(name))).toEqual([]);
    }
    expect(tools.map((tool) => tool.name)).toContain("get_guide");
  });
});

describe("tool surface", () => {
  it("lists read, export, and edit tools with strict schemas and never upload or store keys", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names.sort()).toEqual([...READ_TOOLS, "export_screenshots", ...EDIT_TOOLS].sort());
    expect(tools.find((tool) => tool.name === "update_element")?.description)
      .toContain("x, y, width, height, rotation, opacity");
    expect(names.some((name) => /upload|store.?key|credential|secret/i.test(name))).toBe(false);
    for (const tool of tools) {
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      expect(tool.inputSchema.properties, tool.name).toHaveProperty("project");
      expect(tool.annotations?.openWorldHint, tool.name).toBe(OPEN_WORLD_TOOLS.includes(tool.name));
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(READ_TOOLS.includes(tool.name));
    }
    const removals = tools.filter((tool) => tool.annotations?.destructiveHint).map((tool) => tool.name).sort();
    expect(removals).toEqual(["remove_element", "remove_layout", "remove_locale", "remove_screen", "remove_screen_size"]);
    expect(client.getInstructions()).toMatch(/human-only/);
  });

  it("registers only tools that never write in read-only mode", async () => {
    const client = await connect({ readOnly: true });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...READ_TOOLS].sort());
  });

  it("drops the project argument when pinned and refuses one passed anyway", async () => {
    const { projectPath } = await projectFolder();
    const other = await projectFolder();
    const client = await connect({ project: projectPath });
    const { tools } = await client.listTools();
    expect(tools.every((tool) => !Object.hasOwn(tool.inputSchema.properties ?? {}, "project"))).toBe(true);

    const refused = await call(client, "set_element_text", { project: other.projectPath, screen: "hero", element: "title", text: "Elsewhere" });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/Unrecognized key.*project/);
    expect((await saved(other.projectPath)).layouts[0].screens[0].elements[0].content).toBe("Track every run");

    const pinnedResult = await call(client, "inspect_project");
    expect((pinnedResult.structuredContent as { projectPath: string }).projectPath).toBe(projectPath);
  });
});

describe("read tools", () => {
  it("summarizes a project found from a folder, and includes the document on request", async () => {
    const { dir, projectPath } = await projectFolder();
    const client = await connect({ cwd: dir });
    const result = await call(client, "inspect_project", { includeDocument: true });
    expect(result.isError).toBeFalsy();
    const summary = result.structuredContent as Record<string, unknown> & { layout: { screens: unknown[] }; document: { meta: unknown } };
    expect(summary).toMatchObject({
      projectPath,
      revision: expect.stringMatching(/^[a-f0-9]{64}$/),
      name: "MCP",
      layouts: [{ id: "default", name: "Default", mode: "isolated", screenCount: 1, locales: ["en"] }],
      layout: { id: "default", locales: [{ locale: "en", direction: "ltr" }] },
      publishing: {},
    });
    expect(summary.layout.screens).toEqual([expect.objectContaining({
      position: 1, id: "hero", platform: "apple", device: "iphone", locale: "en", storeTargetId: null, elementCount: 2,
    })]);
    expect(summary.document.meta).toEqual({ name: "MCP", schemaVersion: 1 });
    expect(JSON.parse(textOf(result))).toEqual(summary);
  });

  it("finds a project in the screenshot-studio subfolder of a relative project argument", async () => {
    const parent = await makeTempRoot("mcp-parent-");
    const { dir } = await projectFolder();
    const nested = join(parent, "repo", "screenshot-studio");
    await mkdir(join(parent, "repo"));
    await cp(dir, nested, { recursive: true });
    const client = await connect({ cwd: parent });
    const result = await call(client, "inspect_project", { project: "repo" });
    expect((result.structuredContent as { projectPath: string }).projectPath).toBe(join(nested, "app-store-screenshots.json"));
  });

  it("reports a missing project as a tool error", async () => {
    const empty = await makeTempRoot("mcp-empty-");
    const client = await connect({ cwd: empty });
    const result = await call(client, "inspect_project");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/No app-store-screenshots\.json/);
  });

  it("checks like check --json and filters issues", async () => {
    const { projectPath } = await projectFolder([{
      id: "default", name: "Default", mode: "isolated",
      screens: [screen("hero", "en", [text("title", "Hi"), { ...SHOT, assetUrl: "assets/missing.png" }]), screen("hero-de", "de")],
    }]);
    const client = await connect();
    const check = await call(client, "check_project", { project: projectPath });
    const report = check.structuredContent as { ok: boolean; textMeasured: boolean; counts: { blockers: number }; issues: Array<{ kind: string; level: string }> };
    expect(check.isError).toBeFalsy();
    expect(report.ok).toBe(false);
    expect(report.textMeasured).toBe(false);
    expect(report.counts.blockers).toBeGreaterThan(0);

    const missing = await call(client, "list_issues", { project: projectPath, kind: "missing-image" });
    const listed = missing.structuredContent as { matched: number; issues: Array<{ kind: string; screenId: string; elementId: string }> };
    expect(listed.matched).toBe(1);
    expect(listed.issues[0]).toMatchObject({ kind: "missing-image", screenId: "hero", elementId: "shot" });

    const none = await call(client, "list_issues", { project: projectPath, screen: "nowhere" });
    expect((none.structuredContent as { matched: number }).matched).toBe(0);
  });

  it("reports an invalid project document as a blocker instead of failing", async () => {
    const { projectPath } = await projectFolder();
    await writeFile(projectPath, JSON.stringify({ meta: { name: "Broken", schemaVersion: 1 }, layouts: [] }));
    const client = await connect();
    const check = await call(client, "check_project", { project: projectPath });
    expect(check.structuredContent).toMatchObject({ ok: false, issues: [{ kind: "invalid-project", level: "blocker" }] });
  });

  it("lists and returns elements and screens", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "list_elements"))).toContain("hero en title text \"Track every run\"");
    expect(JSON.parse(textOf(await call(client, "get_element", { screen: "hero", element: "subtitle" })))).toMatchObject({ id: "subtitle", content: "Every mile" });
    expect(JSON.parse(textOf(await call(client, "get_screen", { screen: "hero" })))).toMatchObject({ id: "hero", artboard: { width: 1206 } });
    const unknown = await call(client, "get_element", { screen: "hero", element: "nope" });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toBe('Unknown element "nope" on screen "hero"');
  });

  it("returns the generated project schema with its limits", async () => {
    const client = await connect();
    const result = await call(client, "get_project_schema");
    expect(textOf(result, 0)).toMatch(/screenshots check is the authoritative validation/);
    expect(JSON.parse(textOf(result, 1))).toMatchObject({ type: "object", additionalProperties: false });
  });

  it("lists themes and templates the apply and add tools accept", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "list_themes"))).toMatch(/^built-in /m);
    const templates = JSON.parse(textOf(await call(client, "list_templates")));
    expect(templates).toBeTypeOf("object");
  });
});

describe("edit tools", () => {
  it("edits text, patches, adds, and removes elements through validated writes", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });

    expect(textOf(await call(client, "set_element_text", { screen: "hero", element: "title", text: "--Run faster" })))
      .toBe("Updated text of hero/title");
    expect(textOf(await call(client, "update_element", { screen: "hero", element: "title", patch: { color: "#00FF00", size: 64 } })))
      .toBe("Updated hero/title");
    const added = await call(client, "add_element", { screen: "hero", type: "screenshot", props: { assetUrl: "assets/shot.png" } });
    expect(added.isError).toBeFalsy();
    expect(textOf(await call(client, "remove_element", { screen: "hero", element: "subtitle" }))).toMatch(/subtitle/);

    const elements = (await saved(projectPath)).layouts[0].screens[0].elements;
    expect(elements[0]).toMatchObject({ id: "title", content: "--Run faster", color: "#00FF00", size: 64 });
    expect(elements.map((element: { type: string }) => element.type)).toEqual(["text", "screenshot"]);
    expect(elements[1]).toMatchObject({ assetUrl: "assets/shot.png" });
  });

  it("sets highlights from bracket markup with set_element_text", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "set_element_text", {
      screen: "hero", element: "title", text: "Run [faster]", markup: true, colors: ["#FFD60A"],
    }))).toBe("Updated text of hero/title");
    expect((await saved(projectPath)).layouts[0].screens[0].elements[0]).toMatchObject({
      content: "Run faster",
      fragments: [{ start: 4, end: 10, color: "#FFD60A" }],
    });
  });

  it("refuses broken markup and a bad colour in set_element_text and leaves the file untouched", async () => {
    const { projectPath } = await projectFolder();
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    const broken = await call(client, "set_element_text", { screen: "hero", element: "title", text: "Run [faster", markup: true, colors: ["#FFD60A"] });
    expect(broken.isError).toBe(true);
    expect(textOf(broken)).toContain('Invalid --markup text: "[" at character 5 is never closed');
    const badColour = await call(client, "set_element_text", { screen: "hero", element: "title", text: "Run [faster]", markup: true, colors: ["yellow"] });
    expect(badColour.isError).toBe(true);
    expect(textOf(badColour)).toContain('--color needs hex colours such as #FFD60A, separated by commas; got "yellow"');
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("refuses a field the element type does not allow and leaves the file untouched", async () => {
    const { projectPath } = await projectFolder();
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    const result = await call(client, "update_element", { screen: "hero", element: "title", patch: { assetUrl: "assets/shot.png" } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^Cannot set assetUrl on text/);
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("reports a strict-schema violation readably and writes nothing", async () => {
    const { projectPath } = await projectFolder();
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    const result = await call(client, "set_screen_background", { screen: "hero", background: { type: "solid", color: "green", extra: true } });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/background/);
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("refuses a media path outside the project folder", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    const result = await call(client, "add_element", { screen: "hero", type: "image", props: { assetUrl: "../outside.png" } });
    expect(result.isError).toBe(true);
    expect((await saved(projectPath)).layouts[0].screens[0].elements).toHaveLength(2);
  });

  it("validates arguments against the tool schema before any runner sees them", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    const badType = await call(client, "add_element", { screen: "hero", type: "group" });
    expect(badType.isError).toBe(true);
    expect(textOf(badType)).toMatch(/Input validation error/);
    const badPosition = await call(client, "reorder_screen", { screen: "hero", position: 0 });
    expect(badPosition.isError).toBe(true);
    const missing = await call(client, "set_element_text", { screen: "hero", element: "title" });
    expect(missing.isError).toBe(true);
  });

  it("manages screens and locales", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });

    const added = await call(client, "add_screen", { platform: "apple", device: "iphone", locale: "en", id: "details", name: "Details" });
    expect(added.isError, textOf(added)).toBeFalsy();
    expect((await call(client, "reorder_screen", { screen: "details", position: 1 })).isError).toBeFalsy();
    expect((await call(client, "set_screen_background", { screen: "details", background: { type: "solid", color: "#101820" } })).isError).toBeFalsy();
    expect((await call(client, "add_locale", { locale: "ar", from: "en", direction: "rtl" })).isError).toBeFalsy();
    expect((await call(client, "set_locale_direction", { locale: "ar", direction: "ltr" })).isError).toBeFalsy();

    let screens = (await saved(projectPath)).layouts[0].screens as Array<{ id: string; locale: string; direction: string; background: unknown }>;
    expect(screens[0]).toMatchObject({ id: "details", background: { type: "solid", color: "#101820" } });
    expect(screens.filter((candidate) => candidate.locale === "ar").map((candidate) => candidate.direction)).toEqual(["ltr", "ltr"]);

    const mismatch = await call(client, "add_screen", { platform: "android", device: "iphone", locale: "en" });
    expect(mismatch.isError).toBe(true);
    expect(textOf(mismatch)).toMatch(/Unsupported platform\/device pair/);

    expect((await call(client, "remove_locale", { locale: "ar" })).isError).toBeFalsy();
    expect((await call(client, "remove_screen", { screen: "details" })).isError).toBeFalsy();
    screens = (await saved(projectPath)).layouts[0].screens;
    expect(screens.map((candidate) => candidate.id)).toEqual(["hero"]);
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("copies a screen into another locale", async () => {
    const { projectPath } = await projectFolder([{ id: "default", name: "Default", mode: "isolated", screens: [screen("hero", "en"), screen("hero-de", "de")] }]);
    const client = await connect({ project: projectPath });
    const result = await call(client, "copy_screen_to_locale", { screen: "hero", locale: "de" });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect((await saved(projectPath)).layouts[0].screens.filter((candidate: { locale: string }) => candidate.locale === "de")).toHaveLength(2);
  });

  it("sets store app identifiers and rejects malformed ones", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    const result = await call(client, "set_publishing_ids", { googlePackage: "com.example.app", appleAppId: "123456" });
    expect(JSON.parse(textOf(result))).toEqual({ google: { packageName: "com.example.app" }, apple: { appId: "123456" } });
    const bad = await call(client, "set_publishing_ids", { appleAppId: "abc" });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/Apple app id/);
    const neither = await call(client, "set_publishing_ids", {});
    expect(neither.isError).toBe(true);
  });

  it("asks for a layout when the project has more than one", async () => {
    const { projectPath } = await projectFolder([
      { id: "launch", name: "Launch", mode: "isolated", screens: [screen("hero", "en")] },
      { id: "summer", name: "Summer", mode: "isolated", screens: [screen("hero", "en")] },
    ]);
    const client = await connect({ project: projectPath });
    const ambiguous = await call(client, "set_element_text", { screen: "hero", element: "title", text: "Hot" });
    expect(ambiguous.isError).toBe(true);
    expect(textOf(ambiguous)).toMatch(/layout/i);
    expect((await call(client, "set_element_text", { screen: "hero", element: "title", text: "Hot", layout: "Summer" })).isError).toBeFalsy();
    const layouts = (await saved(projectPath)).layouts;
    expect(layouts.map((layout: { screens: Array<{ elements: Array<{ content: string }> }> }) => layout.screens[0]!.elements[0]!.content))
      .toEqual(["Track every run", "Hot"]);
  });

  it("serves consistent read-only snapshots while independent MCP clients repeatedly edit", async () => {
    const { projectPath } = await projectFolder();
    const reader = await connect({ project: projectPath, readOnly: true });
    const writers = await Promise.all([connect({ project: projectPath }), connect({ project: projectPath })]);
    const elements = ["title", "subtitle"];
    await Promise.all([
      ...writers.map(async (writer, index) => {
        for (let revision = 0; revision < 16; revision += 1) {
          const result = await call(writer, "set_element_text", {
            screen: "hero", element: elements[index], text: `Writer ${index} revision ${revision}`,
          });
          expect(result.isError, textOf(result)).toBeFalsy();
        }
      }),
      (async () => {
        for (let index = 0; index < 64; index += 1) {
          const result = await call(reader, "inspect_project", { includeDocument: true });
          expect(result.isError, textOf(result)).toBeFalsy();
          expect(result.structuredContent).toMatchObject({
            revision: expect.stringMatching(/^[a-f0-9]{64}$/),
            document: { layouts: [{ screens: [{ id: "hero", elements: [
              expect.objectContaining({ id: "title", content: expect.any(String) }),
              expect.objectContaining({ id: "subtitle", content: expect.any(String) }),
            ] }] }] },
          });
        }
      })(),
    ]);
    expect((await saved(projectPath)).layouts[0].screens[0].elements.map(({ content }: { content: string }) => content))
      .toEqual(["Writer 0 revision 15", "Writer 1 revision 15"]);
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("serializes parallel edits through the project lock without losing any", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    const results = await Promise.all([
      call(client, "set_element_text", { screen: "hero", element: "title", text: "One" }),
      call(client, "set_element_text", { screen: "hero", element: "subtitle", text: "Two" }),
      call(client, "update_element", { screen: "hero", element: "title", patch: { y: 40 } }),
    ]);
    expect(results.map((result) => result.isError ?? false)).toEqual([false, false, false]);
    const elements = (await saved(projectPath)).layouts[0].screens[0].elements;
    expect(elements[0]).toMatchObject({ content: "One", y: 40 });
    expect(elements[1]).toMatchObject({ content: "Two" });
  });
});

describe("render tools", () => {
  function renderDependencies() {
    const server = { url: "http://127.0.0.1:4000", exited: new Promise<Error>(() => undefined), stop: vi.fn(async () => undefined) };
    const exportScreenToPng = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>(async () => Buffer.from("png"));
    const prepareRender = vi.fn(async () => "chromium" as const);
    return { server, exportScreenToPng, prepareRender, dependencies: { prepareRender, export: { startWebServer: vi.fn(async () => server), exportScreenToPng } } };
  }

  it("exports into the project's export folder through the shared exporter and reports progress", async () => {
    const { dir, projectPath } = await projectFolder();
    const render = renderDependencies();
    const stdout = vi.spyOn(process.stdout, "write");
    const client = await connect({ project: projectPath, dependencies: render.dependencies });
    const progress: string[] = [];
    const result = await client.callTool({ name: "export_screenshots", arguments: { screen: "hero" } }, undefined, {
      onprogress: (notification) => { progress.push(notification.message ?? ""); },
    }) as CallToolResult;

    expect(result.isError, textOf(result)).toBeFalsy();
    expect(textOf(result)).toMatch(/^Exported .*\(1206x2622\)$/);
    expect(progress).toEqual([textOf(result)]);
    expect(render.prepareRender).toHaveBeenCalledWith("export");
    expect(render.exportScreenToPng.mock.calls[0]![0]).toMatchObject({ projectPath, layoutId: "default", screenId: "hero", browser: "chromium" });
    expect(render.server.stop).toHaveBeenCalledOnce();
    expect(await readdir(join(dir, "export"))).toHaveLength(1);
    expect(stdout).not.toHaveBeenCalled();
  });

  it("reports bundle attempts while rendering without adding progress to the tool result", async () => {
    const screens = [screen("hero", "en"), screen("details", "en")];
    const { projectPath } = await projectFolder([{ id: "default", name: "Default", mode: "isolated", screens }]);
    const { dependencies } = renderDependencies();
    const events: string[] = [];
    const createRenderBrowserSession: ExportCommandDependencies["createRenderBrowserSession"] = async () => ({
      renderScreenToPng: async ({ screenId }) => {
        const { width, height } = screens[0]!.artboard;
        const png = await pngBytes(width, height);
        events.push(`Rendered ${screenId}`);
        return png;
      },
      close: async () => undefined,
    });
    const client = await connect({
      project: projectPath,
      dependencies: { ...dependencies, export: { ...dependencies.export, createRenderBrowserSession } },
    });
    const result = await client.callTool({ name: "export_screenshots", arguments: {} }, undefined, {
      onprogress: (notification) => { events.push(notification.message ?? ""); },
    }) as CallToolResult;

    expect(result.isError, textOf(result)).toBeFalsy();
    expect(textOf(result)).toMatch(/^Exported 2 screenshots to .+\nWrote bundle .+$/);
    expect(events).toEqual([
      "Rendering screenshots (0 of 2 attempted)", "Rendered hero",
      "Rendering screenshots (1 of 2 attempted)", "Rendered details",
      "Rendering screenshots (2 of 2 attempted)", "Packaging screenshots",
      ...textOf(result).split("\n"),
    ]);
  });

  it("exports with the system browser SCREENSHOTS_BROWSER names in the server's environment", async () => {
    const { projectPath } = await projectFolder();
    const { prepareRender: _pinned, ...dependencies } = renderDependencies().dependencies;
    const exportScreenToPng = dependencies.export.exportScreenToPng;
    const client = await connect({ project: projectPath, env: { SCREENSHOTS_BROWSER: "chrome" }, dependencies });
    const result = await call(client, "export_screenshots", { screen: "hero" });
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(exportScreenToPng.mock.calls[0]![0]).toMatchObject({ browser: "chrome" });
  });

  it("reports missing browsers as a tool error without rendering", async () => {
    const { projectPath } = await projectFolder();
    const render = renderDependencies();
    render.prepareRender.mockRejectedValueOnce(new Error("Playwright's Chromium headless shell is not installed."));
    const client = await connect({ project: projectPath, dependencies: render.dependencies });
    const result = await call(client, "export_screenshots", {});
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/not installed/);
    expect(render.exportScreenToPng).not.toHaveBeenCalled();
  });

  it("refuses an export argument combination the CLI refuses", async () => {
    const { projectPath } = await projectFolder();
    const render = renderDependencies();
    const client = await connect({ project: projectPath, dependencies: render.dependencies });
    const result = await call(client, "export_screenshots", { size: "iphone-6-9" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/--size requires --screen/);
  });

  it("runs one render at a time", async () => {
    const { projectPath } = await projectFolder();
    const render = renderDependencies();
    let active = 0;
    let peak = 0;
    render.exportScreenToPng.mockImplementation(async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      active -= 1;
      return Buffer.from("png");
    });
    const client = await connect({ project: projectPath, dependencies: render.dependencies });
    const results = await Promise.all([1, 2, 3].map(() => call(client, "export_screenshots", { screen: "hero" })));
    expect(results.every((result) => !result.isError)).toBe(true);
    expect(peak).toBe(1);
  });

  it("measures text in the render host for check with render", async () => {
    const { projectPath } = await projectFolder();
    const render = renderDependencies();
    const collect = vi.fn(async () => []);
    const client = await connect({
      project: projectPath,
      dependencies: { prepareRender: render.prepareRender, check: { startWebServer: vi.fn(async () => render.server), collectRenderedLayoutIssues: collect } },
    });
    const result = await call(client, "check_project", { render: true });
    expect(result.structuredContent).toMatchObject({ ok: true, textMeasured: true });
    expect(render.prepareRender).toHaveBeenCalledWith("check");
    expect(collect).toHaveBeenCalledOnce();
  });

  it("routes renders through the editor inside an editor agent run, without a project path", async () => {
    const { projectPath } = await projectFolder();
    const throughEditor = vi.fn(async (command: string) => (command === "check"
      ? { output: JSON.stringify({ layoutId: "default", layoutName: "Default", textMeasured: true, strict: false, ok: true, counts: { blockers: 0, warnings: 0 }, issues: [] }), exitCode: 0 }
      : { output: "Exported 1 file", exitCode: 0 }));
    const render = renderDependencies();
    const client = await connect({
      project: projectPath,
      env: { SCREENSHOT_STUDIO_RENDER_INBOX: "/tmp/claude-0/inbox" },
      dependencies: { ...render.dependencies, renderThroughEditor: throughEditor },
    });
    expect(textOf(await call(client, "export_screenshots", { locale: "en" }))).toBe("Exported 1 file");
    expect(throughEditor).toHaveBeenCalledWith("export", { locale: "en" }, "/tmp/claude-0/inbox");
    expect((await call(client, "check_project", { render: true })).structuredContent).toMatchObject({ textMeasured: true });
    expect(throughEditor).toHaveBeenLastCalledWith("check", { render: "true", json: "true" }, "/tmp/claude-0/inbox");
    expect(render.prepareRender).not.toHaveBeenCalled();
    expect(render.exportScreenToPng).not.toHaveBeenCalled();
  });
});
