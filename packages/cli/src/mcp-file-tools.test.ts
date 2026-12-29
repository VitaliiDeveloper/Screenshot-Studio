// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ListRootsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot } from "@screenshot-studio/core/test-support";
import { call, cleanupMcpTests, connect, pngBytes, projectFolder, saved, screen, text, textOf } from "./mcp-test-support.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupMcpTests();
});

const fontFixture = fileURLToPath(new URL("../../../fixtures/sample/assets/fonts/Pacifico-Regular.ttf", import.meta.url));

/** English and German screens that pair by name, as a fresh clone leaves them: German still in English. */
function bilingualLayout() {
  return [{
    id: "default", name: "Default", mode: "isolated",
    screens: [
      screen("hero", "en", [text("title", "Track every run"), text("subtitle", "Every mile")], "Hero"),
      screen("hero-de", "de", [text("de-title", "Track every run"), text("de-subtitle", "Every mile")], "Hero"),
    ],
  }];
}

function contentOf(project: { layouts: Array<{ screens: Array<{ id: string; elements: Array<{ id: string; content?: string }> }> }> }, screenId: string, elementId: string) {
  return project.layouts[0]!.screens.find(({ id }) => id === screenId)!.elements.find(({ id }) => id === elementId)!.content;
}

describe("import_asset", () => {
  it("imports an image from the project folder into assets/imported and reports its project-relative path", async () => {
    const { dir, projectPath } = await projectFolder();
    await mkdir(join(dir, "captures"));
    await writeFile(join(dir, "captures", "Home Screen.png"), await pngBytes(8, 16));
    const client = await connect({ project: projectPath });
    const result = await call(client, "import_asset", { source: "captures/Home Screen.png" });
    expect(result.isError, textOf(result)).toBeFalsy();
    const [, path] = /^Imported (assets\/imported\/\S+\.png)$/.exec(textOf(result)) ?? [];
    expect(path).toBeDefined();
    expect((await readFile(join(dir, ...path!.split("/")))).length).toBeGreaterThan(0);
    // The imported path is ready for an element.
    expect((await call(client, "add_element", { screen: "hero", type: "image", props: { assetUrl: path } })).isError).toBeFalsy();
  });

  it("rasterizes an SVG at the requested width", async () => {
    const { dir, projectPath } = await projectFolder();
    await writeFile(join(dir, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"><rect width="10" height="20" fill="#f00"/></svg>');
    const client = await connect({ project: projectPath });
    const result = await call(client, "import_asset", { source: "logo.svg", width: 40 });
    expect(textOf(result)).toMatch(/^Imported assets\/imported\/logo\.png \(rasterized from SVG\)$/);
  });

  it("refuses a file outside the project unless the client shared its folder", async () => {
    const { dir, projectPath } = await projectFolder();
    const elsewhere = await makeTempRoot("mcp-shared-");
    await writeFile(join(elsewhere, "shot.png"), await pngBytes());
    const source = join(elsewhere, "shot.png");

    const noRoots = await connect({ project: projectPath });
    const refused = await call(noRoots, "import_asset", { source });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/must be inside the project folder \(this client shares no MCP roots\)/);
    const otherRoot = await connect({ project: projectPath, clientRoots: [await makeTempRoot("mcp-unrelated-")] });
    expect(textOf(await call(otherRoot, "import_asset", { source }))).toMatch(/or a root the client shared/);
    await expect(readdir(join(dir, "assets"))).resolves.toEqual(["shot.png"]);

    const shared = await connect({ project: projectPath, clientRoots: [elsewhere] });
    const imported = await call(shared, "import_asset", { source });
    expect(imported.isError, textOf(imported)).toBeFalsy();
    expect(textOf(imported)).toMatch(/^Imported assets\/imported\/shot\.png$/);
  });

  it("reports a client that declares roots but cannot list them, without reading anything", async () => {
    const { dir, projectPath } = await projectFolder();
    const client = await connect({ project: projectPath, clientRoots: [] });
    client.setRequestHandler(ListRootsRequestSchema, async () => {
      throw new Error("roots unavailable");
    });
    const result = await call(client, "import_asset", { source: "assets/shot.png" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/^Could not list the client's roots: .*roots unavailable/);
    expect(await readdir(join(dir, "assets"))).toEqual(["shot.png"]);
  });

  it("refuses hidden and credential-like paths and the store-key folder, even in a shared root", async () => {
    const { projectPath } = await projectFolder();
    const shared = await makeTempRoot("mcp-shared-");
    const dataRoot = join(shared, "data");
    await mkdir(join(dataRoot, "store-credentials"), { recursive: true });
    await mkdir(join(shared, ".cache"));
    for (const file of [join(dataRoot, "store-credentials", "key.png"), join(shared, ".cache", "a.png"), join(shared, "credentials.png")]) {
      await writeFile(file, await pngBytes());
    }
    const client = await connect({ project: projectPath, clientRoots: [shared], env: { SCREENSHOT_STUDIO_DATA_ROOT: dataRoot } });
    expect(textOf(await call(client, "import_asset", { source: join(dataRoot, "store-credentials", "key.png") }))).toMatch(/store key file/);
    expect(textOf(await call(client, "import_asset", { source: join(shared, ".cache", "a.png") }))).toMatch(/hidden, credential-like/);
    expect(textOf(await call(client, "import_asset", { source: join(shared, "credentials.png") }))).toMatch(/hidden, credential-like/);
  });

  it("reports the runner's own validation for a file that is not an image", async () => {
    const { dir, projectPath } = await projectFolder();
    await writeFile(join(dir, "notes.png"), "not an image");
    const client = await connect({ project: projectPath });
    const result = await call(client, "import_asset", { source: "notes.png" });
    expect(result.isError).toBe(true);
    const width = await call(client, "import_asset", { source: "assets/shot.png", width: 10 });
    expect(textOf(width)).toBe("--width applies only to SVG sources");
    expect(await readdir(join(dir, "assets"))).toEqual(["shot.png"]);
  });
});

describe("font tools", () => {
  it("adds a font file and applies it to a locale's built-in text", async () => {
    const { dir, projectPath } = await projectFolder();
    await copyFile(fontFixture, join(dir, "Pacifico.ttf"));
    const client = await connect({ project: projectPath });
    const added = await call(client, "add_font_file", { file: "Pacifico.ttf", family: "Pacifico", weight: 400 });
    expect(textOf(added)).toBe("Pacifico 400 uploaded assets/fonts/pacifico-400.ttf");
    const applied = await call(client, "apply_font", { family: "Pacifico", locale: "en" });
    expect(textOf(applied)).toBe('Set 2 text layers in locale en in "Pacifico"');
    const project = await saved(projectPath);
    expect(project.fonts).toEqual([{ family: "Pacifico", source: "uploaded", path: "assets/fonts/pacifico-400.ttf", weight: 400 }]);
    expect(project.layouts[0].screens[0].elements.map((element: { fontFamily: string }) => element.fontFamily)).toEqual(["Pacifico", "Pacifico"]);
  });

  it("refuses a font file outside the allowed roots and an out-of-range weight", async () => {
    const { projectPath } = await projectFolder();
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "add_font_file", { file: fontFixture, family: "Pacifico" }))).toMatch(/must be inside the project folder/);
    const weight = await call(client, "add_font_file", { file: "Pacifico.ttf", family: "Pacifico", weight: 950 });
    expect(weight.isError).toBe(true);
    expect(textOf(weight)).toMatch(/Input validation error/);
    expect((await saved(projectPath)).fonts).toEqual([]);
  });

  it("downloads a Google font through the injected fetch", async () => {
    const { projectPath } = await projectFolder();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("@font-face { src: url(https://fonts.gstatic.com/s/pacifico/v1/p.ttf) format('truetype'); }"))
      .mockResolvedValueOnce(new Response(new Uint8Array(await readFile(fontFixture))));
    const client = await connect({ project: projectPath, dependencies: { font: { fetch } } });
    const result = await call(client, "add_google_font", { family: "Pacifico" });
    expect(textOf(result)).toBe("Pacifico 400 google assets/fonts/pacifico-400.ttf");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("copy tools", () => {
  it("exports a copy table to a project-relative file and imports the edited table", async () => {
    const { dir, projectPath } = await projectFolder(bilingualLayout());
    const client = await connect({ project: projectPath });
    const exported = await call(client, "export_copy", { out: "copy/copy.json" });
    expect(exported.isError, textOf(exported)).toBeFalsy();
    expect(exported.structuredContent).toMatchObject({ path: "copy/copy.json", layout: "default", base: "en", locales: ["de"], rows: 2 });

    const file = join(dir, "copy", "copy.json");
    const table = JSON.parse(await readFile(file, "utf8"));
    table.rows[0].text.de = "Jeden Lauf";
    await writeFile(file, JSON.stringify(table));
    const imported = await call(client, "import_copy", { file: "copy/copy.json" });
    expect(imported.structuredContent).toMatchObject({ written: 1, skipped: 0 });
    expect(contentOf(await saved(projectPath), "hero-de", "de-title")).toBe("Jeden Lauf");

    const again = await call(client, "export_copy", { out: "copy/copy.json" });
    expect(again.isError).toBe(true);
    expect(textOf(again)).toMatch(/already exists; pass --force/);
    expect((await call(client, "export_copy", { out: "copy/copy.json", force: true })).isError).toBeFalsy();
  });

  it("refuses output outside the project, over project assets, or with a bad extension", async () => {
    const { dir, projectPath } = await projectFolder(bilingualLayout());
    const before = await readFile(projectPath, "utf8");
    const client = await connect({ project: projectPath });
    for (const out of ["../copy.csv", join(dir, "copy.csv"), "copy\\copy.csv"]) {
      expect(textOf(await call(client, "export_copy", { out }))).toMatch(/must be a relative path inside the project folder/);
    }
    expect(textOf(await call(client, "export_copy", { out: "assets/copy.csv" }))).toMatch(/must not target the project document, its lock file, or project assets/);
    expect(textOf(await call(client, "export_copy", { out: "app-store-screenshots.json", force: true }))).toMatch(/must not target the project document/);
    expect(textOf(await call(client, "export_copy", { out: "copy.txt" }))).toMatch(/must end in .csv or .json/);
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("refuses to import a copy table from outside the allowed roots", async () => {
    const { projectPath } = await projectFolder(bilingualLayout());
    const elsewhere = await makeTempRoot("mcp-copy-");
    await writeFile(join(elsewhere, "copy.csv"), "screen,element,source,de\n");
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "import_copy", { file: join(elsewhere, "copy.csv") }))).toMatch(/must be inside the project folder/);
  });
});

describe("translation tools", () => {
  async function fillTranslation(path: string, translations: Record<string, string>) {
    const job = JSON.parse(await readFile(path, "utf8")) as { rows: Array<{ screen: string; element: string; translation: string }> };
    for (const row of job.rows) row.translation = translations[`${row.screen}/${row.element}`] ?? row.translation;
    await writeFile(path, JSON.stringify(job));
  }

  it("reports status, exports a job, and imports it with static fit", async () => {
    const { dir, projectPath } = await projectFolder(bilingualLayout());
    const client = await connect({ project: projectPath });
    const status = await call(client, "translation_status", { locales: ["de"] });
    expect(status.structuredContent).toMatchObject({ layout: "default", base: "en", locales: [expect.objectContaining({ locale: "de", untranslated: 2 })] });

    const exported = await call(client, "export_translation", { locale: "de", out: "translations/de.json" });
    expect(exported.structuredContent).toMatchObject({ path: "translations/de.json", locale: "de", rows: 2 });
    const file = join(dir, "translations", "de.json");
    await fillTranslation(file, { "hero/title": "Jeden Lauf", "hero/subtitle": "Jeder Kilometer" });

    const dryRun = await call(client, "import_translation", { file: "translations/de.json", dryRun: true });
    expect(dryRun.structuredContent).toMatchObject({ dryRun: true, written: 2, ok: true });
    expect(contentOf(await saved(projectPath), "hero-de", "de-title")).toBe("Track every run");

    const imported = await call(client, "import_translation", { file: "translations/de.json" });
    expect(imported.isError, textOf(imported)).toBeFalsy();
    expect(imported.structuredContent).toMatchObject({ dryRun: false, locale: "de", written: 2, measured: false, ok: true });
    expect(contentOf(await saved(projectPath), "hero-de", "de-subtitle")).toBe("Jeder Kilometer");
  });

  it("exports a highlighted row as marked markup and imports its translation into highlights", async () => {
    const layout = bilingualLayout();
    const title = layout[0]!.screens[0]!.elements[0]! as Record<string, unknown>;
    title.fragments = [{ start: 12, end: 15, color: "#FFD60A" }];
    const { dir, projectPath } = await projectFolder(layout);
    const client = await connect({ project: projectPath });
    await call(client, "export_translation", { locale: "de", out: "de.json" });
    const file = join(dir, "de.json");
    const job = JSON.parse(await readFile(file, "utf8")) as { rows: Array<{ element: string; source: string; markup: boolean }> };
    expect(job.rows.map(({ element, source, markup }) => [element, source, markup])).toEqual([
      ["title", "Track every [run]", true],
      ["subtitle", "Every mile", false],
    ]);
    await fillTranslation(file, { "hero/title": "Jeden [Lauf] verfolgen" });

    const imported = await call(client, "import_translation", { file: "de.json" });
    expect(imported.structuredContent).toMatchObject({ written: 1, skipped: 0 });
    const deTitle = (await saved(projectPath)).layouts[0].screens[1].elements[0];
    expect(deTitle).toMatchObject({ content: "Jeden Lauf verfolgen", fragments: [{ start: 6, end: 10, color: "#FFD60A" }] });
  });

  it("marks the call an error when fit fails, though the text is written", async () => {
    const { dir, projectPath } = await projectFolder(bilingualLayout());
    const client = await connect({ project: projectPath });
    await call(client, "export_translation", { locale: "de", out: "de.json" });
    await fillTranslation(join(dir, "de.json"), { "hero/title": "Eins\nZwei\nDrei\nVier" });
    const result = await call(client, "import_translation", { file: "de.json" });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ ok: false, fit: [expect.objectContaining({ kind: "line-limit", level: "error" })] });
    expect(contentOf(await saved(projectPath), "hero-de", "de-title")).toBe("Eins\nZwei\nDrei\nVier");
  });

  it("measures overflow through the same render check as check_project", async () => {
    const { dir, projectPath } = await projectFolder(bilingualLayout());
    const server = { url: "http://127.0.0.1:4000", exited: new Promise<Error>(() => undefined), stop: vi.fn(async () => undefined) };
    const collect = vi.fn(async () => []);
    const prepareRender = vi.fn(async () => "chromium" as const);
    const client = await connect({
      project: projectPath,
      dependencies: { prepareRender, check: { startWebServer: vi.fn(async () => server), collectRenderedLayoutIssues: collect } },
    });
    await call(client, "export_translation", { locale: "de", out: "de.json" });
    await fillTranslation(join(dir, "de.json"), { "hero/title": "Jeden Lauf" });
    const result = await call(client, "import_translation", { file: "de.json", render: true });
    expect(result.structuredContent).toMatchObject({ written: 1, measured: true, ok: true });
    expect(prepareRender).toHaveBeenCalledWith("check");
    expect(collect).toHaveBeenCalledOnce();
    expect(server.stop).toHaveBeenCalledOnce();
  });

  it("refuses an output path that leaves the project and a job from outside the allowed roots", async () => {
    const { projectPath } = await projectFolder(bilingualLayout());
    const client = await connect({ project: projectPath });
    expect(textOf(await call(client, "export_translation", { locale: "de", out: "../de.json" }))).toMatch(/relative path inside the project folder/);
    const elsewhere = await makeTempRoot("mcp-translate-");
    await writeFile(join(elsewhere, "de.json"), "{}");
    expect(textOf(await call(client, "import_translation", { file: join(elsewhere, "de.json") }))).toMatch(/must be inside the project folder/);
    expect((await call(client, "export_translation", { locale: "de,fr", out: "de.json" })).isError).toBe(true);
  });
});
