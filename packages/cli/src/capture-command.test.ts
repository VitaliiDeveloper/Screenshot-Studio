// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function androidRun(options: { devices: string; characteristics?: string; screen?: Buffer }) {
  return vi.fn<RunProcess>(async (_command, args) => {
    if (args[0] === "devices") return ok(`List of devices attached\n${options.devices}\n`);
    if (args.includes("getprop")) return ok(`${options.characteristics ?? "emulator"}\n`);
    if (args.includes("screencap")) return ok(options.screen ?? Buffer.alloc(0));
    throw new Error(`unexpected adb call: ${args.join(" ")}`);
  });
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

function context(run: RunProcess, platform: NodeJS.Platform = "linux"): CaptureContext {
  return { run, platform, env: {} };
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
    expect(resolveCaptureAction(["android"], { locale: "pt-BR", name: "Home.PNG" })).toMatchObject({ locale: "pt-BR", name: "Home" });
  });

  it("checks --device against the platform and refuses option-like device ids", () => {
    expect(() => resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "macos" }))
      .toThrow(/--device macos is not an iOS Simulator output family; use one of: iphone, ipad, tvos, watchos, visionos/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", device: "iphone" }))
      .toThrow(/not an Android output family/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", serial: "-d" })).toThrow(/not a device serial/u);
    expect(resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "ipad", udid: "ABC", refresh: "true", layout: "Default" }))
      .toMatchObject({ kind: "ios", device: "ipad", udid: "ABC", refresh: true, layout: "Default" });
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
