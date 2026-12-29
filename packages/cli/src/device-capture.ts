// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { inspectPng } from "@screenshot-studio/core/export";
import { SCREEN_DEVICES_BY_PLATFORM } from "@screenshot-studio/core/model";

/**
 * Reads the screen of a booted iOS Simulator (`xcrun simctl`) or a connected Android device or
 * emulator (`adb`). Every tool runs from an argument array without a shell, so a UDID, serial, or
 * path is never interpreted by one. This module only returns PNG bytes; the capture command feeds
 * them to the ordinary capture import.
 */

const MAX_STDERR_CHARS = 4_096;
const LIST_TIMEOUT_MS = 30_000;
const PROPERTY_TIMEOUT_MS = 15_000;
const CAPTURE_TIMEOUT_MS = 60_000;
const MAX_LIST_BYTES = 16 * 1024 * 1024;
const MAX_PROPERTY_BYTES = 64 * 1024;
/** A screenshot larger than this is not a device screen; capture import caps its whole input at 512 MiB. */
export const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;

const PLATFORM_TOOLS_URL = "https://developer.android.com/tools/releases/platform-tools";
const ANDROID_DEVICE_SETUP_URL = "https://developer.android.com/studio/run/device";

export interface ProcessResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: Buffer;
  stderr: string;
}

export interface RunProcessOptions {
  timeoutMs: number;
  maxStdoutBytes: number;
}

export type RunProcess = (
  command: string,
  args: readonly string[],
  options: RunProcessOptions,
) => Promise<ProcessResult>;

export type SpawnProcess = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

/** The tool itself could not be started because it is not installed where it was looked up. */
export class CaptureToolMissingError extends Error {
  override name = "CaptureToolMissingError";

  constructor(readonly command: string) {
    super(`${command} was not found`);
  }
}

export class DeviceCaptureError extends Error {
  override name = "DeviceCaptureError";
}

export function createProcessRunner(spawn: SpawnProcess = nodeSpawn as SpawnProcess): RunProcess {
  return (command, args, { timeoutMs, maxStdoutBytes }) => new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(command, [...args], { shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      reject(startError(command, error));
      return;
    }
    const chunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderr = "";
    let failure: Error | undefined;
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    const abort = (error: Error) => {
      failure ??= error;
      child.kill();
    };
    const timer = setTimeout(() => {
      abort(new DeviceCaptureError(`${command} did not finish within ${Math.ceil(timeoutMs / 1000)} s`));
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (failure) return;
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > maxStdoutBytes) {
        abort(new DeviceCaptureError(`${command} wrote more than ${maxStdoutBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR_CHARS) stderr += chunk.toString("utf8");
    });
    child.once("error", (error) => settle(() => reject(startError(command, error))));
    child.once("close", (code, signal) => settle(() => {
      if (failure) reject(failure);
      else resolve({ code, signal, stdout: Buffer.concat(chunks), stderr: stderr.slice(0, MAX_STDERR_CHARS) });
    }));
  });
}

function startError(command: string, error: unknown): Error {
  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") return new CaptureToolMissingError(command);
  return error instanceof Error ? error : new Error(String(error));
}

export interface CaptureContext {
  run: RunProcess;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Parent directory for the private folder `simctl` writes its screenshot into. */
  tempRoot?: string;
  /** Waits between batch captures; tests replace it so they never sleep. */
  sleep?: (milliseconds: number) => Promise<void>;
  /** Progress for a person watching a delayed capture; never part of the command's result. */
  notify?: (message: string) => void;
}

export function defaultCaptureContext(): CaptureContext {
  return {
    run: createProcessRunner(),
    platform: process.platform,
    env: process.env,
    // stderr, so stdout carries only the command's result.
    notify: (message) => process.stderr.write(`${message}\n`),
  };
}

function describeExit(result: ProcessResult): string {
  return result.signal ? `signal ${result.signal}` : `exit code ${result.code}`;
}

function stderrSummary(stderr: string): string {
  const lines = stderr.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).slice(0, 5);
  return lines.length > 0 ? `: ${lines.join(" ")}` : "";
}

function pngOrThrow(bytes: Buffer, source: string): Uint8Array {
  try {
    inspectPng(bytes);
  } catch {
    throw new DeviceCaptureError(`${source} did not return a valid PNG screenshot`);
  }
  return new Uint8Array(bytes);
}

// iOS Simulator --------------------------------------------------------------------------------

export type SimulatorDevice = (typeof SCREEN_DEVICES_BY_PLATFORM)["apple"][number];
/** Output families an iOS Simulator can show; macOS apps do not run in one. */
export const SIMULATOR_DEVICES: readonly SimulatorDevice[] = SCREEN_DEVICES_BY_PLATFORM.apple
  .filter((device) => device !== "macos");

export interface BootedSimulator {
  udid: string;
  name: string;
  /** Human runtime name, such as `iOS 18.2`. */
  runtime: string;
  /** Output family the simulator's runtime and model imply, when they imply exactly one. */
  device?: SimulatorDevice;
}

export class SimulatorUnsupportedError extends DeviceCaptureError {
  override name = "SimulatorUnsupportedError";

  constructor(platform: NodeJS.Platform) {
    super(
      `iOS Simulator capture needs macOS with Xcode (xcrun simctl); this machine runs ${platform}. `
        + "Capture Android here with `screenshots capture android`, or save Simulator PNGs on a Mac "
        + "and bring them in with `screenshots import <dir>`.",
    );
  }
}

function runtimeParts(runtimeId: string): { os: string; version: string } {
  const last = runtimeId.split(".").at(-1) ?? runtimeId;
  const [os = last, ...version] = last.split("-");
  return { os, version: version.join(".") };
}

export function inferSimulatorDevice(
  runtimeId: string,
  deviceTypeIdentifier: string,
  name: string,
): SimulatorDevice | undefined {
  const { os } = runtimeParts(runtimeId);
  if (os === "watchOS") return "watchos";
  if (os === "tvOS") return "tvos";
  if (os === "xrOS" || os === "visionOS") return "visionos";
  if (os !== "iOS") return undefined;
  const model = `${deviceTypeIdentifier} ${name}`;
  if (/iPad/u.test(model)) return "ipad";
  if (/iPhone|iPod/u.test(model)) return "iphone";
  return undefined;
}

interface SimctlDevice {
  udid?: unknown;
  name?: unknown;
  state?: unknown;
  deviceTypeIdentifier?: unknown;
}

/** Booted simulators from `xcrun simctl list devices --json`, sorted by name then UDID. */
export function parseBootedSimulators(json: string): BootedSimulator[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new DeviceCaptureError("xcrun simctl list returned output that is not JSON");
  }
  const runtimes = (parsed as { devices?: unknown } | null)?.devices;
  if (!runtimes || typeof runtimes !== "object") {
    throw new DeviceCaptureError("xcrun simctl list returned JSON without a devices map");
  }
  const booted: BootedSimulator[] = [];
  for (const [runtimeId, devices] of Object.entries(runtimes as Record<string, unknown>)) {
    if (!Array.isArray(devices)) continue;
    const { os, version } = runtimeParts(runtimeId);
    const runtime = version ? `${os} ${version}` : os;
    for (const entry of devices as SimctlDevice[]) {
      if (entry?.state !== "Booted" || typeof entry.udid !== "string" || typeof entry.name !== "string") continue;
      const typeId = typeof entry.deviceTypeIdentifier === "string" ? entry.deviceTypeIdentifier : "";
      const device = inferSimulatorDevice(runtimeId, typeId, entry.name);
      booted.push({ udid: entry.udid, name: entry.name, runtime, ...(device ? { device } : {}) });
    }
  }
  return booted.sort((left, right) => (
    left.name === right.name ? compare(left.udid, right.udid) : compare(left.name, right.name)
  ));
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

async function runSimctl(context: CaptureContext, args: readonly string[], options: RunProcessOptions): Promise<ProcessResult> {
  if (context.platform !== "darwin") throw new SimulatorUnsupportedError(context.platform);
  let result: ProcessResult;
  try {
    result = await context.run("xcrun", ["simctl", ...args], options);
  } catch (error) {
    if (error instanceof CaptureToolMissingError) {
      throw new DeviceCaptureError(
        "xcrun was not found. Install Xcode from the App Store, open it once, "
          + "and select it with `sudo xcode-select -s /Applications/Xcode.app`.",
      );
    }
    throw error;
  }
  if (result.code === 0) return result;
  if (/unable to find utility "simctl"/u.test(result.stderr)) {
    throw new DeviceCaptureError(
      "simctl is part of the full Xcode app, not the Command Line Tools alone. Install Xcode and run "
        + "`sudo xcode-select -s /Applications/Xcode.app`.",
    );
  }
  throw new DeviceCaptureError(`xcrun simctl ${args[0]} failed (${describeExit(result)})${stderrSummary(result.stderr)}`);
}

export async function listBootedSimulators(context: CaptureContext): Promise<BootedSimulator[]> {
  const result = await runSimctl(context, ["list", "devices", "--json"], {
    timeoutMs: LIST_TIMEOUT_MS,
    maxStdoutBytes: MAX_LIST_BYTES,
  });
  return parseBootedSimulators(result.stdout.toString("utf8"));
}

/**
 * Saves the screenshot into a fresh private folder and reads it back with a size cap: a file path
 * works with every Xcode that ships `simctl io`, unlike writing the PNG to stdout.
 */
export async function captureSimulatorScreen(context: CaptureContext, udid: string): Promise<Uint8Array> {
  if (context.platform !== "darwin") throw new SimulatorUnsupportedError(context.platform);
  const directory = await mkdtemp(join(context.tempRoot ?? tmpdir(), "screenshots-capture-"));
  try {
    const path = join(directory, "screen.png");
    await runSimctl(context, ["io", udid, "screenshot", "--type=png", path], {
      timeoutMs: CAPTURE_TIMEOUT_MS,
      maxStdoutBytes: MAX_PROPERTY_BYTES,
    });
    let handle;
    try {
      handle = await open(path, "r");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new DeviceCaptureError(`xcrun simctl io screenshot did not save a screenshot for ${udid}`);
      }
      throw error;
    }
    try {
      const { size } = await handle.stat();
      if (size > MAX_CAPTURE_BYTES) {
        throw new DeviceCaptureError(`The Simulator screenshot is larger than ${MAX_CAPTURE_BYTES} bytes`);
      }
      return pngOrThrow(await handle.readFile(), "xcrun simctl io screenshot");
    } finally {
      await handle.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

// Android --------------------------------------------------------------------------------------

export type AndroidOutputDevice = (typeof SCREEN_DEVICES_BY_PLATFORM)["android"][number];
export const ANDROID_DEVICES: readonly AndroidOutputDevice[] = SCREEN_DEVICES_BY_PLATFORM.android;

export interface AndroidDevice {
  serial: string;
  /** adb connection state: `device` is ready; others include `unauthorized`, `offline`, and `no permissions`. */
  state: string;
  model?: string;
  product?: string;
}

const ADB_STATES: ReadonlySet<string> = new Set([
  "device", "offline", "unauthorized", "authorizing", "connecting", "bootloader", "recovery",
  "rescue", "sideload", "host", "unknown",
]);

/** Parses `adb devices -l`; daemon notices and other non-device lines are ignored. */
export function parseAdbDevices(output: string): AndroidDevice[] {
  const devices: AndroidDevice[] = [];
  for (const rawLine of output.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("*") || line.startsWith("List of devices")) continue;
    const tokens = line.split(/\s+/u);
    const [serial, first, second] = tokens;
    if (!serial || !first) continue;
    let state: string;
    let rest: string[];
    if (first === "no" && second?.startsWith("permissions")) {
      state = "no permissions";
      rest = tokens.slice(3);
    } else if (ADB_STATES.has(first)) {
      state = first;
      rest = tokens.slice(2);
    } else {
      continue;
    }
    const properties = new Map<string, string>();
    for (const token of rest) {
      const separator = token.indexOf(":");
      if (separator > 0) properties.set(token.slice(0, separator), token.slice(separator + 1));
    }
    const model = properties.get("model")?.replaceAll("_", " ");
    const product = properties.get("product");
    devices.push({ serial, state, ...(model ? { model } : {}), ...(product ? { product } : {}) });
  }
  return devices;
}

export type AndroidDeviceInference =
  | { kind: "inferred"; device: AndroidOutputDevice }
  | { kind: "ambiguous"; candidates: readonly AndroidOutputDevice[] };

/** Maps `ro.build.characteristics` to an output family; a tablet needs its screen class from the user. */
export function inferAndroidDevice(characteristics: string): AndroidDeviceInference {
  const traits = new Set(characteristics.split(",").map((trait) => trait.trim().toLowerCase()));
  if (traits.has("watch")) return { kind: "inferred", device: "wear" };
  if (traits.has("tv")) return { kind: "inferred", device: "tv" };
  if (traits.has("automotive")) return { kind: "inferred", device: "automotive" };
  if (traits.has("tablet")) return { kind: "ambiguous", candidates: ["tablet-7", "tablet-10"] };
  return { kind: "inferred", device: "phone" };
}

/** `adb` on PATH first, then the Platform-Tools of an SDK named by ANDROID_HOME or ANDROID_SDK_ROOT. */
export function adbCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const path = platform === "win32" ? win32 : posix;
  const executable = platform === "win32" ? "adb.exe" : "adb";
  const roots = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter((root): root is string => Boolean(root?.trim()));
  return [...new Set(["adb", ...roots.map((root) => path.join(root.trim(), "platform-tools", executable))])];
}

/** Runs adb commands through the first candidate that exists, remembering it for later calls. */
export class AdbClient {
  private resolved: string | undefined;

  constructor(private readonly context: CaptureContext) {}

  async run(args: readonly string[], options: RunProcessOptions): Promise<ProcessResult> {
    const candidates = this.resolved ? [this.resolved] : adbCandidates(this.context.env, this.context.platform);
    for (const candidate of candidates) {
      let result: ProcessResult;
      try {
        result = await this.context.run(candidate, args, options);
      } catch (error) {
        if (error instanceof CaptureToolMissingError) continue;
        throw error;
      }
      this.resolved = candidate;
      if (result.code !== 0) {
        throw new DeviceCaptureError(`adb ${args.join(" ")} failed (${describeExit(result)})${stderrSummary(result.stderr)}`);
      }
      return result;
    }
    throw new DeviceCaptureError(
      "adb was not found on PATH or in $ANDROID_HOME/platform-tools or $ANDROID_SDK_ROOT/platform-tools. "
        + `Install Android SDK Platform-Tools (${PLATFORM_TOOLS_URL}) and add it to PATH.`,
    );
  }

  async listDevices(): Promise<AndroidDevice[]> {
    const result = await this.run(["devices", "-l"], { timeoutMs: LIST_TIMEOUT_MS, maxStdoutBytes: MAX_LIST_BYTES });
    return parseAdbDevices(result.stdout.toString("utf8"));
  }

  async characteristics(serial: string): Promise<string> {
    const result = await this.run(["-s", serial, "shell", "getprop", "ro.build.characteristics"], {
      timeoutMs: PROPERTY_TIMEOUT_MS,
      maxStdoutBytes: MAX_PROPERTY_BYTES,
    });
    return result.stdout.toString("utf8").trim();
  }

  /** `exec-out` keeps the PNG binary-safe; `shell` would rewrite line endings on some devices. */
  async captureScreen(serial: string): Promise<Uint8Array> {
    const result = await this.run(["-s", serial, "exec-out", "screencap", "-p"], {
      timeoutMs: CAPTURE_TIMEOUT_MS,
      maxStdoutBytes: MAX_CAPTURE_BYTES,
    });
    if (result.stdout.byteLength === 0) {
      throw new DeviceCaptureError(`adb screencap returned no image for ${serial}${stderrSummary(result.stderr)}`);
    }
    return pngOrThrow(result.stdout, "adb screencap");
  }
}

/** Why a listed device cannot be captured, or undefined when it is ready. */
export function androidStateProblem(device: AndroidDevice): string | undefined {
  switch (device.state) {
    case "device":
      return undefined;
    case "unauthorized":
      return `${device.serial} has not authorized this computer for USB debugging. Unlock it, accept `
        + "the \"Allow USB debugging?\" prompt, and try again.";
    case "authorizing":
    case "connecting":
      return `${device.serial} is still ${device.state}. Wait a moment and try again.`;
    case "offline":
      return `${device.serial} is offline. Reconnect it or restart the emulator, then run \`adb reconnect\`.`;
    case "no permissions":
      return `adb has no permission to open ${device.serial}. On Linux, install udev rules for the device `
        + `(${ANDROID_DEVICE_SETUP_URL}).`;
    default:
      return `${device.serial} is in "${device.state}" mode, not booted into Android.`;
  }
}
