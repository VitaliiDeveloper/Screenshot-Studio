// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { runCaptureCommand } from "./capture-command.js";
import {
  STORE_SPECS_PATH,
  androidRun,
  context,
  png,
  projectFolder,
  readProject,
  screencapSerials,
} from "./capture-command-test-support.js";
import type { ProcessResult } from "./device-capture.js";

afterEach(removeTempRoots);

describe("capture --save-raw", () => {
  it("keeps every original at its import path, where `screenshots import` reads it", async () => {
    const { dir, projectPath } = await projectFolder();
    const home = await png("#123123");
    const search = await png("#321321");
    const raw = join(dir, "screenshots");
    const run = androidRun({ devices: "a device", screens: [home, search] });
    const result = await runCaptureCommand(
      ["android"],
      { project: projectPath, locale: "en", name: "home,search", delay: "0", "save-raw": raw },
      STORE_SPECS_PATH,
      context(run),
    );
    expect((await readFile(join(raw, "android", "phone", "en", "home.png"))).equals(home)).toBe(true);
    expect((await readFile(join(raw, "android", "phone", "en", "search.png"))).equals(search)).toBe(true);
    expect(result.output.split("\n").slice(-2)).toEqual([`Kept 2 originals under ${raw}`, "Imported 2 screenshots"]);
  });

  it("refuses to replace an earlier original before touching the device", async () => {
    const { dir, projectPath } = await projectFolder();
    const raw = join(dir, "raw");
    await mkdir(join(raw, "android", "phone", "en"), { recursive: true });
    const earlier = join(raw, "android", "phone", "en", "search.png");
    await writeFile(earlier, "earlier");
    const run = androidRun({ devices: "a device", screens: [await png("#111111"), await png("#222222")] });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home,search", delay: "0", "save-raw": raw }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow(`--save-raw would replace ${earlier}; choose another directory or move the existing file`);
    expect(screencapSerials(run)).toEqual([]);
    expect(await readFile(earlier, "utf8")).toBe("earlier");
  });

  it("refuses the project's managed assets, its document, and a file before touching the device", async () => {
    const { dir, projectPath } = await projectFolder();
    const run = androidRun({ devices: "a device", screen: await png("#111111") });
    for (const target of [join(dir, "assets"), join(dir, "assets", "raw"), projectPath]) {
      await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", "save-raw": target }, STORE_SPECS_PATH, context(run)))
        .rejects.toThrow(/--save-raw must not be the project document, its lock file, or inside project assets/u);
    }
    const file = join(dir, "notes.txt");
    await writeFile(file, "not a folder");
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", "save-raw": file }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow(`--save-raw ${file} is not a directory`);
    expect(run).not.toHaveBeenCalled();
  });

  it("refuses a linked assets directory, through the link or by its target", async () => {
    const { dir, projectPath } = await projectFolder();
    const shared = await makeTempRoot("screenshot-studio-shared-assets-");
    // A junction needs no privilege on Windows; other platforms ignore the type.
    await symlink(shared, join(dir, "assets"), "junction");
    const run = androidRun({ devices: "a device", screen: await png("#111111") });
    for (const target of [join(dir, "assets", "raw"), join(shared, "raw"), shared]) {
      await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", "save-raw": target }, STORE_SPECS_PATH, context(run)), target)
        .rejects.toThrow(/--save-raw must not be the project document, its lock file, or inside project assets/u);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it.runIf(process.platform === "win32")("refuses project assets named in another case on Windows", async () => {
    const { dir, projectPath } = await projectFolder();
    const run = androidRun({ devices: "a device", screen: await png("#111111") });
    for (const target of [join(dir, "ASSETS"), join(dir, "Assets", "raw"), projectPath.toUpperCase()]) {
      await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", "save-raw": target }, STORE_SPECS_PATH, context(run)), target)
        .rejects.toThrow(/--save-raw must not be the project document, its lock file, or inside project assets/u);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("keeps captures taken before a failure and points to them", async () => {
    const { dir, projectPath } = await projectFolder();
    const raw = join(dir, "raw");
    const first = await png("#111111");
    const failure: ProcessResult = { code: 1, signal: null, stdout: Buffer.alloc(0), stderr: "" };
    const run = androidRun({ devices: "a device", screens: [first, failure] });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "one,two", delay: "0", "save-raw": raw }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow(/Nothing was imported; the 1 capture taken before the failure is kept under .*raw\.$/u);
    expect((await readFile(join(raw, "android", "phone", "en", "one.png"))).equals(first)).toBe(true);
    expect((await readProject(projectPath)).layouts[0]!.screens).toHaveLength(1);
  });

  it("points to the kept originals when the import refuses them", async () => {
    const { dir, projectPath } = await projectFolder();
    const raw = join(dir, "raw");
    const flags = { project: projectPath, locale: "en", name: "home" };
    await runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices: "a device", screen: await png("#111111") })));
    await expect(runCaptureCommand(["android"], { ...flags, "save-raw": raw }, STORE_SPECS_PATH, context(androidRun({ devices: "a device", screen: await png("#222222") }))))
      .rejects.toThrow(/already uses capture "android-phone-en-home"; refresh it instead[\s\S]*\nThe original captures are kept under .*raw\.$/u);
    expect((await readFile(join(raw, "android", "phone", "en", "home.png"))).byteLength).toBeGreaterThan(0);
  });
});
