// SPDX-License-Identifier: Apache-2.0
import { EventEmitter } from "node:events";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AdbClient,
  CaptureToolMissingError,
  adbCandidates,
  androidStateProblem,
  captureSimulatorScreen,
  createProcessRunner,
  defaultCaptureContext,
  inferAndroidDevice,
  inferSimulatorDevice,
  listBootedSimulators,
  parseAdbDevices,
  parseBootedSimulators,
  type CaptureContext,
  type ProcessResult,
  type RunProcess,
  type SpawnProcess,
} from "./device-capture.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspace(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "screenshot-studio-device-capture-"));
  temporaryRoots.push(root);
  return root;
}

function png(): Promise<Buffer> {
  return sharp({ create: { width: 6, height: 12, channels: 4, background: "#204060" } }).png().toBuffer();
}

function ok(stdout: string | Buffer = ""): ProcessResult {
  return { code: 0, signal: null, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), stderr: "" };
}

function failed(stderr: string, code = 1): ProcessResult {
  return { code, signal: null, stdout: Buffer.alloc(0), stderr };
}

function context(run: RunProcess, overrides: Partial<CaptureContext> = {}): CaptureContext {
  return { run, platform: "darwin", env: {}, ...overrides };
}

class FakeChild extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly kill = vi.fn(() => {
    queueMicrotask(() => this.emit("close", null, "SIGTERM"));
    return true;
  });
}

function fakeSpawn(behave: (child: FakeChild) => void): { spawn: SpawnProcess; calls: Array<[string, string[], SpawnOptions]> } {
  const calls: Array<[string, string[], SpawnOptions]> = [];
  const spawn: SpawnProcess = (command, args, options) => {
    calls.push([command, args, options]);
    const child = new FakeChild();
    queueMicrotask(() => behave(child));
    return child as unknown as ChildProcess;
  };
  return { spawn, calls };
}

const RUN_OPTIONS = { timeoutMs: 1_000, maxStdoutBytes: 1_024 };

describe("defaultCaptureContext", () => {
  it("reports progress on stderr so stdout carries only the command result", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stdout = vi.spyOn(process.stdout, "write");
    try {
      const context = defaultCaptureContext();
      expect(context).toMatchObject({ platform: process.platform, env: process.env });
      expect(context.sleep).toBeUndefined();
      context.notify!("[1/2] Show \"home\"");
      expect(stderr).toHaveBeenCalledWith("[1/2] Show \"home\"\n");
      expect(stdout).not.toHaveBeenCalled();
    } finally {
      stderr.mockRestore();
      stdout.mockRestore();
    }
  });
});

describe("createProcessRunner", () => {
  it("runs the tool from an argument array without a shell and collects its output", async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.stdout.write("first ");
      child.stdout.end("second");
      child.stderr.end("note");
      child.emit("close", 0, null);
    });
    const result = await createProcessRunner(spawn)("adb", ["-s", "serial; rm -rf /", "devices"], RUN_OPTIONS);
    expect(result).toEqual({ code: 0, signal: null, stdout: Buffer.from("first second"), stderr: "note" });
    expect(calls).toEqual([["adb", ["-s", "serial; rm -rf /", "devices"], expect.objectContaining({
      shell: false,
      windowsHide: true,
    })]]);
  });

  it("reports a tool that cannot be found as missing", async () => {
    const { spawn } = fakeSpawn((child) => {
      child.emit("error", Object.assign(new Error("spawn adb ENOENT"), { code: "ENOENT" }));
    });
    await expect(createProcessRunner(spawn)("adb", [], RUN_OPTIONS)).rejects.toBeInstanceOf(CaptureToolMissingError);
  });

  it("passes other start failures through", async () => {
    const failure = Object.assign(new Error("spawn EACCES"), { code: "EACCES" });
    const { spawn } = fakeSpawn((child) => child.emit("error", failure));
    await expect(createProcessRunner(spawn)("adb", [], RUN_OPTIONS)).rejects.toBe(failure);
  });

  it("kills a tool that does not finish in time", async () => {
    let started: FakeChild | undefined;
    const { spawn } = fakeSpawn((child) => { started = child; });
    await expect(createProcessRunner(spawn)("xcrun", [], { timeoutMs: 10, maxStdoutBytes: 10 }))
      .rejects.toThrow("xcrun did not finish within 1 s");
    expect(started?.kill).toHaveBeenCalledOnce();
  });

  it("kills a tool whose output passes the byte cap", async () => {
    let started: FakeChild | undefined;
    const { spawn } = fakeSpawn((child) => {
      started = child;
      child.stdout.write(Buffer.alloc(8));
      child.stdout.write(Buffer.alloc(8));
    });
    await expect(createProcessRunner(spawn)("adb", [], { timeoutMs: 1_000, maxStdoutBytes: 10 }))
      .rejects.toThrow("adb wrote more than 10 bytes");
    expect(started?.kill).toHaveBeenCalledOnce();
  });
});

describe("iOS Simulator", () => {
  const SIMCTL_JSON = JSON.stringify({
    devices: {
      "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [
        { udid: "B-PHONE", name: "iPhone 16 Pro", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro" },
        { udid: "C-PAD", name: "iPad Pro 13-inch (M4)", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4-8GB" },
        { udid: "D-OFF", name: "iPhone SE", state: "Shutdown", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation" },
      ],
      "com.apple.CoreSimulator.SimRuntime.watchOS-11-2": [
        { udid: "A-WATCH", name: "Apple Watch Ultra 2", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.Apple-Watch-Ultra-2-49mm" },
      ],
      "com.apple.CoreSimulator.SimRuntime.xrOS-2-2": [],
    },
  });

  it("lists booted simulators with their runtime and output family", () => {
    expect(parseBootedSimulators(SIMCTL_JSON)).toEqual([
      { udid: "A-WATCH", name: "Apple Watch Ultra 2", runtime: "watchOS 11.2", device: "watchos" },
      { udid: "C-PAD", name: "iPad Pro 13-inch (M4)", runtime: "iOS 18.2", device: "ipad" },
      { udid: "B-PHONE", name: "iPhone 16 Pro", runtime: "iOS 18.2", device: "iphone" },
    ]);
  });

  it("rejects simctl output it cannot read", () => {
    expect(() => parseBootedSimulators("not json")).toThrow(/not JSON/u);
    expect(() => parseBootedSimulators("{}")).toThrow(/without a devices map/u);
  });

  it("infers each simulator family and leaves unknown models to the user", () => {
    expect(inferSimulatorDevice("com.apple.CoreSimulator.SimRuntime.tvOS-18-2", "", "Apple TV 4K")).toBe("tvos");
    expect(inferSimulatorDevice("com.apple.CoreSimulator.SimRuntime.xrOS-2-2", "", "Apple Vision Pro")).toBe("visionos");
    expect(inferSimulatorDevice("com.apple.CoreSimulator.SimRuntime.iOS-18-2", "", "iPod touch (7th generation)")).toBe("iphone");
    expect(inferSimulatorDevice("com.apple.CoreSimulator.SimRuntime.iOS-18-2", "", "Custom")).toBeUndefined();
  });

  it("refuses on a machine that is not a Mac without running anything", async () => {
    const run = vi.fn<RunProcess>();
    await expect(listBootedSimulators(context(run, { platform: "win32" })))
      .rejects.toThrow(/needs macOS with Xcode.*this machine runs win32/u);
    await expect(captureSimulatorScreen(context(run, { platform: "linux" }), "B-PHONE"))
      .rejects.toThrow(/needs macOS/u);
    expect(run).not.toHaveBeenCalled();
  });

  it("explains a missing xcrun and Command Line Tools without Xcode", async () => {
    const missing = vi.fn<RunProcess>(async () => { throw new CaptureToolMissingError("xcrun"); });
    await expect(listBootedSimulators(context(missing))).rejects.toThrow(/xcrun was not found\. Install Xcode/u);
    const toolsOnly = vi.fn<RunProcess>(async () => failed('xcrun: error: unable to find utility "simctl", not a developer tool or in PATH', 72));
    await expect(listBootedSimulators(context(toolsOnly))).rejects.toThrow(/full Xcode app/u);
    const broken = vi.fn<RunProcess>(async () => failed("CoreSimulatorService connection became invalid\n", 2));
    await expect(listBootedSimulators(context(broken)))
      .rejects.toThrow("xcrun simctl list failed (exit code 2): CoreSimulatorService connection became invalid");
  });

  it("captures through simctl io into a private folder that it removes", async () => {
    const root = await workspace();
    const bytes = await png();
    const run = vi.fn<RunProcess>(async (_command, args) => {
      await writeFile(args.at(-1)!, bytes);
      return ok();
    });
    const captured = await captureSimulatorScreen(context(run, { tempRoot: root }), "B-PHONE");
    expect(Buffer.from(captured).equals(bytes)).toBe(true);
    const [command, args] = run.mock.calls[0]!;
    expect(command).toBe("xcrun");
    expect(args.slice(0, 5)).toEqual(["simctl", "io", "B-PHONE", "screenshot", "--type=png"]);
    expect(args.at(-1)!.startsWith(join(root, "screenshots-capture-"))).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it("refuses a screenshot that simctl did not save or that is not a PNG", async () => {
    const root = await workspace();
    const silent = vi.fn<RunProcess>(async () => ok());
    await expect(captureSimulatorScreen(context(silent, { tempRoot: root }), "B-PHONE"))
      .rejects.toThrow(/did not save a screenshot for B-PHONE/u);
    const garbage = vi.fn<RunProcess>(async (_command, args) => {
      await writeFile(args.at(-1)!, "not a png");
      return ok();
    });
    await expect(captureSimulatorScreen(context(garbage, { tempRoot: root }), "B-PHONE"))
      .rejects.toThrow(/did not return a valid PNG/u);
    expect(await readdir(root)).toEqual([]);
  });
});

describe("Android", () => {
  it("parses adb devices -l, skipping daemon notices", () => {
    const output = [
      "* daemon not running; starting now at tcp:5037",
      "* daemon started successfully",
      "List of devices attached",
      "emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:1",
      "R58M1234ABC            unauthorized usb:1-1 transport_id:2",
      "0123456789ABCDEF       no permissions (missing udev rules? user is in the plugdev group); see [http://developer.android.com/tools/device.html] usb:3-2",
      "192.168.1.20:5555      offline transport_id:4",
      "",
    ].join("\r\n");
    expect(parseAdbDevices(output)).toEqual([
      { serial: "emulator-5554", state: "device", model: "sdk gphone64 arm64", product: "sdk_gphone64_arm64" },
      { serial: "R58M1234ABC", state: "unauthorized" },
      { serial: "0123456789ABCDEF", state: "no permissions" },
      { serial: "192.168.1.20:5555", state: "offline" },
    ]);
  });

  it("explains every state that cannot capture", () => {
    expect(androidStateProblem({ serial: "a", state: "device" })).toBeUndefined();
    expect(androidStateProblem({ serial: "a", state: "unauthorized" })).toMatch(/Allow USB debugging/u);
    expect(androidStateProblem({ serial: "a", state: "offline" })).toMatch(/adb reconnect/u);
    expect(androidStateProblem({ serial: "a", state: "no permissions" })).toMatch(/udev rules/u);
    expect(androidStateProblem({ serial: "a", state: "authorizing" })).toMatch(/still authorizing/u);
    expect(androidStateProblem({ serial: "a", state: "recovery" })).toMatch(/"recovery" mode/u);
  });

  it("maps build characteristics to an output family", () => {
    expect(inferAndroidDevice("emulator")).toEqual({ kind: "inferred", device: "phone" });
    expect(inferAndroidDevice("nosdcard,watch")).toEqual({ kind: "inferred", device: "wear" });
    expect(inferAndroidDevice("tv")).toEqual({ kind: "inferred", device: "tv" });
    expect(inferAndroidDevice("automotive")).toEqual({ kind: "inferred", device: "automotive" });
    expect(inferAndroidDevice("tablet,nosdcard")).toEqual({ kind: "ambiguous", candidates: ["tablet-7", "tablet-10"] });
  });

  it("looks for adb on PATH, then in the SDK Platform-Tools", () => {
    expect(adbCandidates({}, "linux")).toEqual(["adb"]);
    expect(adbCandidates({ ANDROID_HOME: "/sdk", ANDROID_SDK_ROOT: "/sdk" }, "darwin"))
      .toEqual(["adb", "/sdk/platform-tools/adb"]);
    expect(adbCandidates({ ANDROID_HOME: "C:\\Android\\Sdk", ANDROID_SDK_ROOT: " " }, "win32"))
      .toEqual(["adb", "C:\\Android\\Sdk\\platform-tools\\adb.exe"]);
  });

  it("falls back to the SDK adb and keeps using it", async () => {
    const run = vi.fn<RunProcess>(async (command) => {
      if (command === "adb") throw new CaptureToolMissingError("adb");
      return ok("List of devices attached\nemulator-5554\tdevice\n");
    });
    const adb = new AdbClient(context(run, { platform: "linux", env: { ANDROID_HOME: "/sdk" } }));
    expect(await adb.listDevices()).toEqual([{ serial: "emulator-5554", state: "device" }]);
    await adb.listDevices();
    expect(run.mock.calls.map(([command]) => command)).toEqual(["adb", "/sdk/platform-tools/adb", "/sdk/platform-tools/adb"]);
  });

  it("explains a missing adb", async () => {
    const run = vi.fn<RunProcess>(async (command) => { throw new CaptureToolMissingError(command); });
    await expect(new AdbClient(context(run, { platform: "win32" })).listDevices())
      .rejects.toThrow(/adb was not found on PATH.*Install Android SDK Platform-Tools/u);
  });

  it("captures with exec-out screencap and checks the PNG", async () => {
    const bytes = await png();
    const run = vi.fn<RunProcess>(async () => ok(bytes));
    const captured = await new AdbClient(context(run, { platform: "win32" })).captureScreen("emulator-5554");
    expect(Buffer.from(captured).equals(bytes)).toBe(true);
    expect(run).toHaveBeenCalledWith("adb", ["-s", "emulator-5554", "exec-out", "screencap", "-p"], expect.any(Object));
  });

  it("refuses an empty, broken, or failed screencap", async () => {
    const empty = new AdbClient(context(vi.fn<RunProcess>(async () => ok()), { platform: "linux" }));
    await expect(empty.captureScreen("s")).rejects.toThrow(/returned no image for s/u);
    const broken = new AdbClient(context(vi.fn<RunProcess>(async () => ok("garbage")), { platform: "linux" }));
    await expect(broken.captureScreen("s")).rejects.toThrow(/did not return a valid PNG/u);
    const failure = new AdbClient(context(vi.fn<RunProcess>(async () => failed("error: device 's' not found")), { platform: "linux" }));
    await expect(failure.captureScreen("s"))
      .rejects.toThrow("adb -s s exec-out screencap -p failed (exit code 1): error: device 's' not found");
  });
});
