// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveFontAction, runFontCommand } from "./font-commands.js";
import { loadProjectFile } from "./project-io.js";

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

const temporaryDirectories: string[] = [];
let validTtf: Buffer;

beforeAll(async () => {
  validTtf = await readFile(new URL("../../../fixtures/sample/assets/fonts/Pacifico-Regular.ttf", import.meta.url));
});

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, {
    recursive: true,
    force: true,
    maxRetries: 5,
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

  it("parses font apply and requires a family and a locale", () => {
    expect(resolveFontAction(["apply", "Noto Sans JP"], { locale: " ja " })).toEqual({ kind: "apply", family: "Noto Sans JP", locale: "ja" });
    expect(() => resolveFontAction(["apply", "Noto Sans JP"], {})).toThrow("Usage: screenshots font apply <family> --locale <locale>");
    expect(() => resolveFontAction(["apply"], { locale: "ja" })).toThrow("Usage: screenshots font apply <family> --locale <locale>");
    expect(() => resolveFontAction(["apply", "Noto Sans JP"], { locale: "ja", weight: "400" })).toThrow(/--weight applies only to font add and font rm/);
    expect(() => resolveFontAction(["rm", "Inter"], { locale: "ja" })).toThrow(/--locale applies only to font apply/);
  });

  it("rejects an extra positional argument instead of dropping it", () => {
    expect(() => resolveFontAction(["list", "Inter"], {})).toThrow('Unexpected argument "Inter"');
    expect(() => resolveFontAction(["add", "a.ttf", "b.ttf"], { family: "Inter" })).toThrow('Unexpected argument "b.ttf"');
    expect(() => resolveFontAction(["rm", "Inter", "Roboto"], {})).toThrow('Unexpected argument "Roboto"');
  });
});

describe("runFontCommand", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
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

  it("sets a CJK locale's built-in text in a registered script font at the closest weights", async () => {
    const { path } = await projectFile();
    const text = (id: string, fontFamily: string, weight: number) => ({
      id, type: "text", x: 0, y: 0, width: 400, height: 100, rotation: 0, opacity: 1, locked: false, visible: true,
      content: "今日の予定", fontFamily, size: 48, weight, lineHeight: 1.2, letterSpacing: 0, align: "left", color: "#FFFFFF",
    });
    const project = JSON.parse(await readFile(path, "utf8"));
    const screen = (id: string, locale: string) => ({ ...project.layouts[0].screens[0], id, locale, elements: [
      text(`${id}-headline`, "Screenshot Studio Display", 800),
      text(`${id}-eyebrow`, "Screenshot Studio Display", 600),
      { id: `${id}-group`, type: "group", x: 0, y: 0, width: 400, height: 100, rotation: 0, opacity: 1, locked: false, visible: true,
        children: [text(`${id}-body`, "Screenshot Studio Sans", 400)] },
    ] });
    project.layouts[0].screens = [screen("hero-en", "en"), screen("hero-ja", "ja")];
    await writeFile(path, JSON.stringify(project));
    for (const weight of ["400", "800"]) {
      const fetch = vi.fn()
        .mockResolvedValueOnce(new Response("@font-face { src: url(https://fonts.gstatic.com/s/notosansjp/v1/jp.ttf) format('truetype'); }"))
        .mockResolvedValueOnce(new Response(new Uint8Array(validTtf)));
      await runFontCommand(path, ["add"], { google: "Noto Sans JP", weight }, { fetch });
    }

    await expect(runFontCommand(path, ["apply", "Noto Sans JP"], { locale: "ja" }))
      .resolves.toBe('Set 3 text layers in locale ja in "Noto Sans JP"');
    const leaves = (id: string) => (async () => (await loadProjectFile(path)).layouts[0]!.screens
      .find((candidate) => candidate.id === id)!.elements
      .flatMap((element) => element.type === "group" ? element.children : [element])
      .map((leaf) => leaf.type === "text" && [leaf.fontFamily, leaf.weight]))();
    // 600 sits between the registered 400 and 800, so it takes the heavier cut.
    await expect(leaves("hero-ja")).resolves.toEqual([["Noto Sans JP", 800], ["Noto Sans JP", 800], ["Noto Sans JP", 400]]);
    await expect(leaves("hero-en")).resolves.toEqual([
      ["Screenshot Studio Display", 800], ["Screenshot Studio Display", 600], ["Screenshot Studio Sans", 400],
    ]);
    await expect(runFontCommand(path, ["apply", "Noto Sans JP"], { locale: "ja" }))
      .resolves.toBe("No built-in-font text in locale ja; nothing changed");
    await expect(runFontCommand(path, ["apply", "Noto Sans KR"], { locale: "ja" })).rejects.toThrow(/"Noto Sans KR" is not registered/);
    await expect(runFontCommand(path, ["apply", "Noto Sans JP"], { locale: "ko" })).rejects.toThrow('No screen uses locale "ko"');
  });

  it("rejects unsupported font files before changing the project", async () => {
    const { dir, path } = await projectFile();
    const source = join(dir, "Inter.txt");
    await writeFile(source, "not a font");
    await expect(runFontCommand(path, ["add", source], { family: "Inter" })).rejects.toThrow(/Unsupported font file/);
    expect((await loadProjectFile(path)).fonts).toEqual([]);
  });
});
