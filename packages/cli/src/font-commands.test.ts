// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveFontAction, runFontCommand } from "./font-commands.js";
import { loadProjectFile } from "./project-io.js";

const temporaryDirectories: string[] = [];
let validTtf: Buffer;

beforeAll(async () => {
  validTtf = await readFile(new URL("../../../fixtures/sample/assets/fonts/Pacifico-Regular.ttf", import.meta.url));
});

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, {
    recursive: true,
    force: true,
  })));
});

async function projectFile() {
  const dir = await mkdtemp(join(tmpdir(), "font-command-"));
  temporaryDirectories.push(dir);
  const path = join(dir, "app-store-screenshots.json");
  await writeFile(path, JSON.stringify({
    meta: { name: "Fonts", schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "default",
    layouts: [{ id: "default", name: "Default", mode: "isolated", screens: [{ id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en", artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#111111" }, elements: [] }] }],
  }));
  return { dir, path };
}

describe("resolveFontAction", () => {
  it("requires a family for uploaded files and validates weights", () => {
    expect(() => resolveFontAction(["add", "font.ttf"], {})).toThrow(/--family/);
    expect(() => resolveFontAction(["add", "font.ttf"], { family: "Inter", weight: "99" })).toThrow(/weight/);
    expect(resolveFontAction(["add"], { google: "Inter", weight: "700" })).toEqual({ kind: "add", source: "google", family: "Inter", weight: 700 });
  });

  it("rejects a flag the subcommand would ignore", () => {
    expect(() => resolveFontAction(["add"], { google: "Inter", family: "Other" })).toThrow(/--family applies only to font add <file>/);
    expect(() => resolveFontAction(["list"], { weight: "700" })).toThrow("--weight applies only to font add and font rm");
  });

  it("rejects an extra positional argument instead of dropping it", () => {
    expect(() => resolveFontAction(["list", "Inter"], {})).toThrow('Unexpected argument "Inter"');
    expect(() => resolveFontAction(["add", "a.ttf", "b.ttf"], { family: "Inter" })).toThrow('Unexpected argument "b.ttf"');
    expect(() => resolveFontAction(["rm", "Inter", "Roboto"], {})).toThrow('Unexpected argument "Roboto"');
  });
});

describe("runFontCommand", () => {
  it("copies, lists, and removes an uploaded font", async () => {
    const { dir, path } = await projectFile();
    const source = join(dir, "Inter.ttf");
    await writeFile(source, validTtf);

    await expect(runFontCommand(
      path,
      ["add", source],
      { family: "Inter", weight: "700" },
    )).resolves.toBe("Inter 700 uploaded assets/fonts/inter-700.ttf");
    expect((await readFile(join(dir, "assets/fonts/inter-700.ttf"))).equals(validTtf)).toBe(true);
    await expect(runFontCommand(path, ["list"], {})).resolves.toContain("Inter 700 uploaded");
    await expect(runFontCommand(
      path,
      ["rm", "Inter"],
      { weight: "700" },
    )).resolves.toBe("");
    await expect(readFile(join(dir, "assets/fonts/inter-700.ttf"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await loadProjectFile(path)).fonts).toEqual([]);
  });

  it("materializes a Google font once from CSS and bytes", async () => {
    const { dir, path } = await projectFile();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("@font-face { src: url(https://fonts.gstatic.com/s/inter/v1/inter.ttf) format('truetype'); }"))
      .mockResolvedValueOnce(new Response(new Uint8Array(validTtf)));

    await runFontCommand(path, ["add"], { google: "Inter" }, { fetch });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await readFile(join(dir, "assets/fonts/inter-400.ttf"))).equals(validTtf)).toBe(true);
    expect((await loadProjectFile(path)).fonts).toEqual([{ family: "Inter", source: "google", path: "assets/fonts/inter-400.ttf", weight: 400 }]);
  });

  it("rejects unsupported font files before changing the project", async () => {
    const { dir, path } = await projectFile();
    const source = join(dir, "Inter.txt");
    await writeFile(source, "not a font");
    await expect(runFontCommand(path, ["add", source], { family: "Inter" })).rejects.toThrow(/Unsupported font file/);
    expect((await loadProjectFile(path)).fonts).toEqual([]);
  });
});
