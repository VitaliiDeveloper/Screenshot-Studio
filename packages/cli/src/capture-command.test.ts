// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import { resolveCaptureAction, runCaptureCommand } from "./capture-command.js";
import type { CaptureContext, ProcessResult, RunProcess } from "./device-capture.js";
import { CaptureToolMissingError } from "./device-capture.js";

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

const STORE_SPECS_PATH = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const temporaryRoots: string[] = [];

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

function sampleProject(): Project {
  return {
    meta: { name: "Capture Project", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Default",
      mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1320, height: 2868 },
        background: { type: "solid", color: "#101827" },
        elements: [],
      }],
    }],
  };
}

async function projectFolder(): Promise<{ dir: string; projectPath: string }> {
  const dir = await mkdtemp(join(tmpdir(), "screenshot-studio-capture-"));
  temporaryRoots.push(dir);
  const projectPath = join(dir, "app-store-screenshots.json");
  await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
  return { dir, projectPath };
}

async function readProject(projectPath: string): Promise<Project> {
  return JSON.parse(await readFile(projectPath, "utf8")) as Project;
}

function png(color: string, width = 9, height = 16): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

function ok(stdout: string | Buffer = ""): ProcessResult {
  return { code: 0, signal: null, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), stderr: "" };
}

function androidRun(options: {
  devices: string;
  characteristics?: string | Record<string, string>;
  screen?: Buffer;
  /** Returned one per screencap call, in order, instead of `screen`. */
  screens?: Array<Buffer | ProcessResult>;
}) {
  const queue = [...(options.screens ?? [])];
  return vi.fn<RunProcess>(async (_command, args) => {
    if (args[0] === "devices") return ok(`List of devices attached\n${options.devices}\n`);
    if (args.includes("getprop")) {
      const traits = typeof options.characteristics === "object" ? options.characteristics[args[1]!] : options.characteristics;
      return ok(`${traits ?? "emulator"}\n`);
    }
    if (args.includes("screencap")) {
      const next = options.screens ? queue.shift() : options.screen;
      if (next === undefined && options.screens) throw new Error("no screen left");
      return next === undefined || Buffer.isBuffer(next) ? ok(next ?? Buffer.alloc(0)) : next;
    }
    throw new Error(`unexpected adb call: ${args.join(" ")}`);
  });
}

function screencapSerials(run: ReturnType<typeof androidRun>): string[] {
  return run.mock.calls.filter(([, args]) => args.includes("screencap")).map(([, args]) => args[1]!);
}

function simulatorRun(screen: Buffer, devices: object[]) {
  return vi.fn<RunProcess>(async (_command, args) => {
    if (args[1] === "list") {
      return ok(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-18-2": devices } }));
    }
    if (args[1] === "io") {
      await writeFile(args.at(-1)!, screen);
      return ok();
    }
    throw new Error(`unexpected simctl call: ${args.join(" ")}`);
  });
}

function context(run: RunProcess, platform: NodeJS.Platform = "linux", extra: Partial<CaptureContext> = {}): CaptureContext {
  return { run, platform, env: {}, ...extra };
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

describe("resolveCaptureAction", () => {
  it("prints usage without a subcommand and refuses unknown ones", () => {
    expect(() => resolveCaptureAction([], {})).toThrow(/^Usage: screenshots capture devices/u);
    expect(() => resolveCaptureAction(["windows"], {})).toThrow(/Unknown capture subcommand: windows/u);
    expect(() => resolveCaptureAction(["devices", "extra"], {})).toThrow('Unexpected argument "extra"');
  });

  it("keeps each flag to the subcommands that read it", () => {
    expect(() => resolveCaptureAction(["devices"], { locale: "en" })).toThrow(/--locale applies only to capture ios and capture android/u);
    expect(() => resolveCaptureAction(["android"], { udid: "X", locale: "en", name: "home" })).toThrow(/--udid applies only to capture ios/u);
    expect(() => resolveCaptureAction(["ios"], { serial: "X", locale: "en", name: "home" })).toThrow(/--serial applies only to capture android/u);
    expect(() => resolveCaptureAction(["ios"], { json: "true", locale: "en", name: "home" })).toThrow(/--json applies only to capture devices/u);
  });

  it("needs a locale and a name that are single portable path segments", () => {
    expect(() => resolveCaptureAction(["android"], { name: "home" })).toThrow(/capture needs --locale/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en" })).toThrow(/capture needs --name/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "../home" })).toThrow(/--name "\.\.\/home" must be/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en/US", name: "home" })).toThrow(/--locale "en\/US" must be/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: ".hidden" })).toThrow(/--name/u);
    expect(resolveCaptureAction(["android"], { locale: "pt-BR", name: "Home.PNG" })).toMatchObject({ locale: "pt-BR", names: ["Home"] });
  });

  it("checks --device against the platform and refuses option-like device ids", () => {
    expect(() => resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "macos" }))
      .toThrow(/--device macos is not an iOS Simulator output family; use one of: iphone, ipad, tvos, watchos, visionos/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", device: "iphone" }))
      .toThrow(/not an Android output family/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", serial: "-d" })).toThrow(/not a device serial/u);
    expect(resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "ipad", udid: "ABC", refresh: "true", layout: "Default" }))
      .toMatchObject({ kind: "ios", devices: ["ipad"], udids: ["ABC"], refresh: true, layout: "Default" });
  });
});

describe("resolveCaptureAction batches", () => {
  const base = { locale: "en" };

  it("reads comma-separated names, devices, and identifiers in order", () => {
    expect(resolveCaptureAction(["android"], {
      ...base, name: "home, search,Settings.png", delay: "2.5", serial: "a,b", device: "phone,tablet-10", "save-raw": "raw",
    })).toMatchObject({
      kind: "android",
      names: ["home", "search", "Settings"],
      serials: ["a", "b"],
      devices: ["phone", "tablet-10"],
      delaySeconds: 2.5,
      saveRawDir: resolve("raw"),
    });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone,ipad" }))
      .toMatchObject({ udids: ["A", "B"], devices: ["iphone", "ipad"] });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A", device: "ipad" }))
      .toMatchObject({ udids: ["A"], devices: ["ipad"] });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", delay: "0" })).toMatchObject({ delaySeconds: 0 });
  });

  it("refuses empty entries and repeated names, UDIDs, and serials", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home,,search", delay: "1" })).toThrow('--name "home,,search" has an empty entry');
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a," })).toThrow(/--serial "a," has an empty entry/u);
    expect(() => resolveCaptureAction(["android"], { ...base, name: "My.Home,my_home", delay: "1" }))
      .toThrow('--name lists "My.Home" and "my_home", which share one capture key; give each screen a distinct name');
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "abc,ABC" })).toThrow("--udid lists ABC more than once");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,a" })).toThrow("--serial lists a more than once");
    // adb serials are case-sensitive, unlike simulator UDIDs.
    expect(resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,A" })).toMatchObject({ serials: ["a", "A"] });
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,-d" })).toThrow(/"-d" is not a device serial/u);
  });

  it("needs a delay between several screens and keeps it to a sane number of seconds", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home,search" }))
      .toThrow("--name lists 2 screens; pass --delay <seconds> to get time to open each screen before it is captured");
    for (const delay of ["soon", "-1", "1e3", "601", "5s", ""]) {
      expect(() => resolveCaptureAction(["android"], { ...base, name: "home", delay }), delay)
        .toThrow(`--delay "${delay}" must be a number of seconds from 0 to 600`);
    }
    expect(resolveCaptureAction(["android"], { ...base, name: "home", delay: "600" })).toMatchObject({ delaySeconds: 600 });
  });

  it("matches a --device list to the selected devices", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b,c", device: "phone,tv" }))
      .toThrow("--device lists 2 families for 3 devices; pass one family per --serial entry, in the same order");
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", device: "iphone,ipad" }))
      .toThrow("--device lists 2 families for 1 device; pass one family, or select several devices with --udid and pass one family per entry");
  });

  it("refuses one --device family for several devices, which would import over each other", () => {
    // One family for every device used to pass parsing and then always fail once the devices were listed.
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone" }))
      .toThrow("--device lists 1 family for 2 devices; pass one family per --udid entry, in the same order");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b", device: "tablet-10" }))
      .toThrow("--device lists 1 family for 2 devices; pass one family per --serial entry, in the same order");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b,c", device: "phone,tv,phone" }))
      .toThrow(
        "--device lists phone for more than one device; one run imports one capture per family, locale, and name. "
          + "Capture them in separate runs under different --name values.",
      );
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone,macos" }))
      .toThrow(/--device macos is not an iOS Simulator output family/u);
  });

  it("keeps --delay and --save-raw to the capturing subcommands", () => {
    expect(() => resolveCaptureAction(["devices"], { delay: "1" })).toThrow(/--delay applies only to capture ios and capture android/u);
    expect(() => resolveCaptureAction(["devices"], { "save-raw": "raw" })).toThrow(/--save-raw applies only to capture ios and capture android/u);
  });
});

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
    const shared = await mkdtemp(join(tmpdir(), "screenshot-studio-shared-assets-"));
    temporaryRoots.push(shared);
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

describe("capture ios", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  const PHONE = { udid: "PHONE-1", name: "iPhone 16 Pro", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro" };
  const PAD = { udid: "PAD-1", name: "iPad Air 11-inch (M2)", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M2" };

  it("refuses on Windows and Linux before reading the project or running a tool", async () => {
    const run = vi.fn<RunProcess>();
    for (const platform of ["win32", "linux"] as const) {
      await expect(runCaptureCommand(["ios"], { project: "missing.json", locale: "en", name: "home" }, STORE_SPECS_PATH, context(run, platform)))
        .rejects.toThrow(/iOS Simulator capture needs macOS/u);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("captures the selected simulator and infers its output family", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const run = simulatorRun(screen, [PHONE, PAD]);
    const result = await runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "pad-1" }, STORE_SPECS_PATH, context(run, "darwin"));
    expect(result.output.split("\n")[0]).toBe("Captured iPad Air 11-inch (M2) (PAD-1) as apple/ipad/en/home.png (9×16)");
    expect(run.mock.calls.at(-1)![1].slice(0, 3)).toEqual(["simctl", "io", "PAD-1"]);
    expect((await readProject(projectPath)).layouts[0]!.screens.at(-1)).toMatchObject({
      id: "apple-ipad-en-home",
      platform: "apple",
      device: "ipad",
    });
  });

  it("asks for --udid when several simulators are booted and explains when none is", async () => {
    const { projectPath } = await projectFolder();
    const flags = { project: projectPath, locale: "en", name: "home" };
    const screen = await png("#445566");
    await expect(runCaptureCommand(["ios"], flags, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE, PAD]), "darwin")))
      .rejects.toThrow("More than one simulator is booted; pass --udid <udid>. Booted: PAD-1 (iPad Air 11-inch (M2)), PHONE-1 (iPhone 16 Pro).");
    await expect(runCaptureCommand(["ios"], flags, STORE_SPECS_PATH, context(simulatorRun(screen, []), "darwin")))
      .rejects.toThrow(/No iOS Simulator is booted/u);
    await expect(runCaptureCommand(["ios"], { ...flags, udid: "GONE" }, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE]), "darwin")))
      .rejects.toThrow(/No booted simulator has UDID GONE\. .*Booted: PHONE-1 \(iPhone 16 Pro\)\./u);
  });

  it("captures several simulators together, each into its own family", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const run = simulatorRun(screen, [PHONE, PAD]);
    const result = await runCaptureCommand(
      ["ios"],
      { project: projectPath, locale: "en", name: "home", udid: "phone-1,PAD-1" },
      STORE_SPECS_PATH,
      context(run, "darwin"),
    );
    expect(result.output.split("\n")).toEqual([
      "Captured iPhone 16 Pro (PHONE-1) as apple/iphone/en/home.png (9×16)",
      "Captured iPad Air 11-inch (M2) (PAD-1) as apple/ipad/en/home.png (9×16)",
      "Imported 2 screenshots",
    ]);
    expect(run.mock.calls.filter(([, args]) => args[1] === "io").map(([, args]) => args[2])).toEqual(["PHONE-1", "PAD-1"]);
    expect((await readProject(projectPath)).layouts[0]!.screens.slice(1).map(({ id }) => id))
      .toEqual(["apple-ipad-en-home", "apple-iphone-en-home"]);
  });

  it("refuses two simulators of one family and names an unclassified one in a list", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const otherPhone = { ...PHONE, udid: "PHONE-2", name: "iPhone 16" };
    const run = simulatorRun(screen, [PHONE, otherPhone]);
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "PHONE-1,PHONE-2" }, STORE_SPECS_PATH, context(run, "darwin")))
      .rejects.toThrow(/iPhone 16 Pro \(PHONE-1\) and iPhone 16 \(PHONE-2\) both capture as apple\/iphone/u);
    expect(run.mock.calls.some(([, args]) => args[1] === "io")).toBe(false);

    const custom = { udid: "X-1", name: "Custom Device", state: "Booted", deviceTypeIdentifier: "custom" };
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "PHONE-1,X-1" }, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE, custom]), "darwin")))
      .rejects.toThrow(/Cannot tell which output family Custom Device is; pass --device <.*> \(one per --udid entry, in order\)$/u);
  });

  it("needs --device for a simulator model it cannot classify", async () => {
    const { projectPath } = await projectFolder();
    const custom = { udid: "X-1", name: "Custom Device", state: "Booted", deviceTypeIdentifier: "custom" };
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home" }, STORE_SPECS_PATH, context(simulatorRun(await png("#000000"), [custom]), "darwin")))
      .rejects.toThrow(/Cannot tell which output family Custom Device is; pass --device/u);
  });
});

describe("capture devices", () => {
  it("lists Android devices and explains why the Simulator is unavailable", async () => {
    const run = vi.fn<RunProcess>(async (_command, args) => {
      if (args[0] === "devices") return ok("List of devices attached\nemulator-5554 device model:Pixel_9\ntab device\nR58 unauthorized\n");
      return ok(args[1] === "tab" ? "tablet\n" : "emulator\n");
    });
    const { output } = await runCaptureCommand(["devices"], {}, STORE_SPECS_PATH, context(run, "win32"));
    const lines = output.split("\n");
    expect(lines[0]).toBe("iOS Simulator (booted):");
    expect(lines[1]).toMatch(/^ {2}unavailable: iOS Simulator capture needs macOS/u);
    expect(lines.slice(2)).toEqual([
      "Android (adb):",
      "  emulator-5554  Pixel 9  --device phone",
      "  tab  --device tablet-7 or tablet-10",
      "  R58  unauthorized",
    ]);
    // The unauthorized device is listed but never queried.
    expect(run.mock.calls.some(([, args]) => args[1] === "R58")).toBe(false);
  });

  it("keeps listing the other devices when one stops answering", async () => {
    const run = vi.fn<RunProcess>(async (_command, args) => {
      if (args[0] === "devices") return ok("List of devices attached\ngone device\nemulator-5554 device\n");
      if (args[1] === "gone") return { code: 1, signal: null, stdout: Buffer.alloc(0), stderr: "error: device 'gone' not found" };
      return ok("emulator\n");
    });
    const { output } = await runCaptureCommand(["devices"], {}, STORE_SPECS_PATH, context(run, "linux"));
    expect(output.split("\n").slice(2)).toEqual(["Android (adb):", "  gone  device", "  emulator-5554  --device phone"]);
  });

  it("prints JSON and reports a missing adb without failing", async () => {
    const run = vi.fn<RunProcess>(async (command, args) => {
      if (command === "adb") throw new CaptureToolMissingError("adb");
      if (args[1] === "list") {
        return ok(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [PHONE_FOR_LIST] } }));
      }
      throw new Error("unexpected");
    });
    const { output } = await runCaptureCommand(["devices"], { json: "true" }, STORE_SPECS_PATH, context(run, "darwin"));
    expect(JSON.parse(output)).toEqual({
      ios: { available: true, simulators: [{ udid: "PHONE-1", name: "iPhone 16 Pro", runtime: "iOS 18.2", device: "iphone" }] },
      android: { available: false, reason: expect.stringMatching(/adb was not found/u), devices: [] },
    });
  });
});

const PHONE_FOR_LIST = {
  udid: "PHONE-1",
  name: "iPhone 16 Pro",
  state: "Booted",
  deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro",
};
