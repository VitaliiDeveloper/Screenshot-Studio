// SPDX-License-Identifier: Apache-2.0
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCaptureCommand } from "./capture-command.js";
import {
  STORE_SPECS_PATH,
  androidRun,
  context,
  digest,
  png,
  projectFolder,
  readProject,
  screencapSerials,
} from "./capture-command-test-support.js";
import type { ProcessResult } from "./device-capture.js";
import { DURABLE_SCENARIO_TIMEOUT_MS } from "./durable-scenario-test-support.js";
import { removeTempRoots } from "@screenshot-studio/core/test-support";

afterEach(removeTempRoots);

describe("capture android batches", () => {
  it("waits before each named screen, then imports every capture in one transaction", async () => {
    const { projectPath } = await projectFolder();
    const home = await png("#112233");
    const search = await png("#445566");
    const run = androidRun({ devices: "emulator-5554 device model:Pixel_9", screens: [home, search] });
    const sleep = vi.fn(async () => {});
    const notify = vi.fn();
    const result = await runCaptureCommand(
      ["android"],
      { project: projectPath, locale: "en", name: "home,search", delay: "3" },
      STORE_SPECS_PATH,
      context(run, "linux", { sleep, notify }),
    );
    expect(sleep.mock.calls).toEqual([[3000], [3000]]);
    expect(notify.mock.calls).toEqual([
      ['[1/2] Show "home" on Pixel 9 (emulator-5554); capturing in 3 s'],
      ['[2/2] Show "search" on Pixel 9 (emulator-5554); capturing in 3 s'],
    ]);
    expect(result.output).toBe([
      "Captured Pixel 9 (emulator-5554) as android/phone/en/home.png (9×16)",
      "Captured Pixel 9 (emulator-5554) as android/phone/en/search.png (9×16)",
      "Imported 2 screenshots",
    ].join("\n"));
    const screens = (await readProject(projectPath)).layouts[0]!.screens;
    expect(screens.map(({ id }) => id)).toEqual(["hero", "android-phone-en-home", "android-phone-en-search"]);
    expect(screens[2]!.elements[0]).toMatchObject({ assetUrl: `assets/imports/android-phone-en-search-${digest(search)}.png` });
  });

  it("does not wait or announce with a zero delay", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({ devices: "a device", screens: [await png("#111111"), await png("#222222")] });
    const sleep = vi.fn(async () => {});
    const notify = vi.fn();
    await runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "one,two", delay: "0" }, STORE_SPECS_PATH, context(run, "linux", { sleep, notify }));
    expect(sleep).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(screencapSerials(run)).toEqual(["a", "a"]);
  });

  it("captures every device for each name and maps each to its own output family", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({
      devices: "phone-1 device model:Pixel_9\ntab-1 device\nwatch-1 device",
      characteristics: { "phone-1": "nosdcard", "watch-1": "watch" },
      screens: await Promise.all(["#100000", "#200000", "#300000", "#400000"].map((color) => png(color))),
    });
    const result = await runCaptureCommand(
      ["android"],
      { project: projectPath, locale: "en", name: "home,search", delay: "1", serial: "phone-1,watch-1" },
      STORE_SPECS_PATH,
      context(run, "linux", { sleep: async () => {} }),
    );
    expect(screencapSerials(run)).toEqual(["phone-1", "watch-1", "phone-1", "watch-1"]);
    expect(result.output.split("\n")).toEqual([
      "Captured Pixel 9 (phone-1) as android/phone/en/home.png (9×16)",
      "Captured watch-1 as android/wear/en/home.png (9×16)",
      "Captured Pixel 9 (phone-1) as android/phone/en/search.png (9×16)",
      "Captured watch-1 as android/wear/en/search.png (9×16)",
      "Imported 4 screenshots",
    ]);
    // Import adds screens in portable path order, whatever order they were captured in.
    expect((await readProject(projectPath)).layouts[0]!.screens.slice(1).map(({ id, device }) => [id, device])).toEqual([
      ["android-phone-en-home", "phone"],
      ["android-phone-en-search", "phone"],
      ["android-wear-en-home", "wear"],
      ["android-wear-en-search", "wear"],
    ]);
  });

  it("maps one --device family per serial, and explains an unclassified tablet", async () => {
    const { projectPath } = await projectFolder();
    const screens = [await png("#101010"), await png("#202020")];
    const run = androidRun({ devices: "tab-a device\ntab-b device", characteristics: "tablet", screens });
    const result = await runCaptureCommand(
      ["android"],
      { project: projectPath, locale: "en", name: "home", serial: "tab-a,tab-b", device: "tablet-7,tablet-10" },
      STORE_SPECS_PATH,
      context(run),
    );
    expect(result.output.split("\n").slice(0, 2)).toEqual([
      "Captured tab-a as android/tablet-7/en/home.png (9×16)",
      "Captured tab-b as android/tablet-10/en/home.png (9×16)",
    ]);
    expect(run.mock.calls.some(([, args]) => args.includes("getprop"))).toBe(false);

    const ambiguous = androidRun({ devices: "phone-1 device\ntab-1 device", characteristics: { "tab-1": "tablet" } });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "other", serial: "phone-1,tab-1" }, STORE_SPECS_PATH, context(ambiguous)))
      .rejects.toThrow("tab-1 is a tablet; pass --device tablet-7 or tablet-10 for its store screenshot class (one per --serial entry, in order)");
    expect(screencapSerials(ambiguous)).toEqual([]);
  });

  it("refuses two devices of one family before capturing anything", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({ devices: "a device model:Pixel_9\nb device model:Pixel_8" });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", serial: "a,b" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow(
        "Pixel 9 (a) and Pixel 8 (b) both capture as android/phone; one run imports one capture per family, locale, "
          + "and name. Capture them in separate runs under different --name values.",
      );
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", serial: "a,missing" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow("adb lists no device missing. Connected: a, b.");
    expect(screencapSerials(run)).toEqual([]);
    expect((await readProject(projectPath)).layouts[0]!.screens).toHaveLength(1);
  });

  it("imports nothing when a later capture fails and says what happened to the earlier ones", async () => {
    const { projectPath } = await projectFolder();
    const failure: ProcessResult = { code: 1, signal: null, stdout: Buffer.alloc(0), stderr: "error: device offline" };
    const run = androidRun({ devices: "a device", screens: [await png("#111111"), failure] });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "one,two", delay: "0" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow(/adb -s a exec-out screencap -p failed \(exit code 1\): error: device offline\nNothing was imported; the 1 capture taken before the failure was discarded\.$/u);
    expect((await readProject(projectPath)).layouts[0]!.screens).toHaveLength(1);
  });

  it("summarizes a batch refresh across changed, unchanged, and unused captures", async () => {
    const { projectPath } = await projectFolder();
    const one = await png("#111111");
    const two = await png("#222222");
    const flags = { project: projectPath, locale: "en", delay: "0" };
    await runCaptureCommand(["android"], { ...flags, name: "one,two" }, STORE_SPECS_PATH, context(androidRun({ devices: "a device", screens: [one, two] })));

    const changed = await png("#333333");
    const result = await runCaptureCommand(
      ["android"],
      { ...flags, name: "one,two,three", refresh: "true" },
      STORE_SPECS_PATH,
      context(androidRun({ devices: "a device", screens: [changed, two, await png("#444444")] })),
    );
    expect(result.output.split("\n").at(-1))
      .toBe("Refreshed 1 capture (1 reference); 1 unchanged; 1 not used by any screen in this layout");
    expect(result.warnings).toContain('No screen in "Default" uses capture "android-phone-en-three"; import without --refresh to add it');
    const screens = (await readProject(projectPath)).layouts[0]!.screens;
    expect(screens).toHaveLength(3);
    expect(screens[1]!.elements[0]).toMatchObject({ assetUrl: `assets/imports/android-phone-en-one-${digest(changed)}.png` });
  });
});

describe("capture android", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("captures the only ready device and imports it as a new screen", async () => {
    const { dir, projectPath } = await projectFolder();
    // Square, so it cannot match the phone lead aspect and import warns.
    const screen = await png("#336699", 10, 10);
    const run = androidRun({
      devices: "emulator-5554\tdevice product:sdk_gphone64 model:Pixel_9 transport_id:1\nR58\tunauthorized",
      screen,
    });
    const result = await runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home" }, STORE_SPECS_PATH, context(run));
    expect(result.output).toBe([
      "Captured Pixel 9 (emulator-5554) as android/phone/en/home.png (10×10)",
      "Imported 1 screenshot",
    ].join("\n"));
    expect(result.warnings).toEqual([expect.stringMatching(/does not match the .* aspect ratio/u)]);
    const added = (await readProject(projectPath)).layouts[0]!.screens.at(-1)!;
    expect(added).toMatchObject({ id: "android-phone-en-home", platform: "android", device: "phone", locale: "en" });
    const resourcePath = `assets/imports/android-phone-en-home-${digest(screen)}.png`;
    expect(added.elements[0]).toMatchObject({ type: "screenshot", assetUrl: resourcePath });
    expect((await readFile(join(dir, resourcePath))).equals(screen)).toBe(true);
  });

  it("refreshes a re-captured screen and refuses to add the same capture twice", async () => {
    const { projectPath } = await projectFolder();
    const flags = { project: projectPath, locale: "en", name: "home", serial: "emulator-5554", device: "tablet-10" };
    const first = await png("#336699");
    const devices = "emulator-5554 device";
    await runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices, screen: first })));

    await expect(runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices, screen: first }))))
      .rejects.toThrow(/invalid entries:\n- "Default" already uses capture "android-tablet-10-en-home"; refresh it instead/u);

    const unchanged = await runCaptureCommand(["android"], { ...flags, refresh: "true" }, STORE_SPECS_PATH, context(androidRun({ devices, screen: first })));
    expect(unchanged.output).toMatch(/Capture "android-tablet-10-en-home" is unchanged; nothing refreshed$/u);

    const second = await png("#993366");
    const refreshed = await runCaptureCommand(["android"], { ...flags, refresh: "true" }, STORE_SPECS_PATH, context(androidRun({ devices, screen: second })));
    expect(refreshed.output).toMatch(/Refreshed 1 capture \(1 reference\)$/u);
    const screens = (await readProject(projectPath)).layouts[0]!.screens;
    expect(screens).toHaveLength(2);
    expect(screens[1]!.elements[0]).toMatchObject({ assetUrl: `assets/imports/android-tablet-10-en-home-${digest(second)}.png` });
  });

  it("reports a refresh that no screen uses without adding one", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({ devices: "emulator-5554 device", screen: await png("#123456") });
    const result = await runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", refresh: "true" }, STORE_SPECS_PATH, context(run));
    expect(result.output).toMatch(/No screen in this layout uses capture "android-phone-en-home"; nothing refreshed\. Run without --refresh to add it\.$/u);
    expect((await readProject(projectPath)).layouts[0]!.screens).toHaveLength(1);
  });

  it("warns when the locale is new in the layout", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({ devices: "emulator-5554 device", screen: await png("#123456") });
    const result = await runCaptureCommand(["android"], { project: projectPath, locale: "en_US", name: "home" }, STORE_SPECS_PATH, context(run));
    expect(result.warnings[0]).toBe('Locale "en_US" is new in layout "Default" (it has en)');
  });

  it("asks which device when several are ready, and explains blocked ones", async () => {
    const { projectPath } = await projectFolder();
    const flags = { project: projectPath, locale: "en", name: "home" };
    await expect(runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices: "a device\nb device" }))))
      .rejects.toThrow("More than one Android device is connected; pass --serial <serial>. Ready: a, b.");
    await expect(runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices: "R58 unauthorized" }))))
      .rejects.toThrow(/R58 has not authorized this computer/u);
    await expect(runCaptureCommand(["android"], flags, STORE_SPECS_PATH, context(androidRun({ devices: "" }))))
      .rejects.toThrow(/No Android device or emulator is connected/u);
    await expect(runCaptureCommand(["android"], { ...flags, serial: "zzz" }, STORE_SPECS_PATH, context(androidRun({ devices: "a device" }))))
      .rejects.toThrow("adb lists no device zzz. Connected: a.");
    await expect(runCaptureCommand(["android"], { ...flags, serial: "a" }, STORE_SPECS_PATH, context(androidRun({ devices: "a offline" }))))
      .rejects.toThrow(/a is offline/u);
  });

  it("needs --device for a tablet", async () => {
    const { projectPath } = await projectFolder();
    const run = androidRun({ devices: "tab device", characteristics: "tablet", screen: await png("#123456") });
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow("tab is a tablet; pass --device tablet-7 or tablet-10 for its store screenshot class");
    expect(run.mock.calls.some(([, args]) => args.includes("screencap"))).toBe(false);
  });

  it("checks the project and layout before touching a device", async () => {
    const { dir, projectPath } = await projectFolder();
    const run = androidRun({ devices: "a device" });
    await expect(runCaptureCommand(["android"], { project: join(dir, "missing.json"), locale: "en", name: "home" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow();
    await expect(runCaptureCommand(["android"], { project: projectPath, locale: "en", name: "home", layout: "nope" }, STORE_SPECS_PATH, context(run)))
      .rejects.toThrow('Unknown layout "nope"');
    expect(run).not.toHaveBeenCalled();
  });
});
