// SPDX-License-Identifier: Apache-2.0
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { captureImportKey } from "@screenshot-studio/core/capture-import";
import { inspectPng, parseStoreSpecs, type StoreSpecs } from "@screenshot-studio/core/export";
import { resolveExistingProjectPath } from "@screenshot-studio/core/storage";
import { rejectExtraArguments, rejectFlagsOutsideSubcommand } from "./command-flags.js";
import {
  ANDROID_DEVICES,
  AdbClient,
  DeviceCaptureError,
  SIMULATOR_DEVICES,
  SimulatorUnsupportedError,
  androidStateProblem,
  captureSimulatorScreen,
  inferAndroidDevice,
  listBootedSimulators,
  type AndroidDevice,
  type AndroidOutputDevice,
  type BootedSimulator,
  type CaptureContext,
  type SimulatorDevice,
} from "./device-capture.js";
import { importCaptureFiles, type ImportCapturesResult } from "./import-command.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectSnapshot, resolveProjectPath } from "./project-io.js";

export const CAPTURE_USAGE = [
  "Usage: screenshots capture devices [--json]",
  "       screenshots capture ios --locale <locale> --name <name> [--udid <udid>] [--device <device>] [--layout <id-or-name>] [--refresh]",
  "       screenshots capture android --locale <locale> --name <name> [--serial <serial>] [--device <device>] [--layout <id-or-name>] [--refresh]",
  `iOS devices: ${SIMULATOR_DEVICES.join(", ")}. Android devices: ${ANDROID_DEVICES.join(", ")}.`,
  "The capture imports as <platform>/<device>/<locale>/<name>.png, like `screenshots import`.",
].join("\n");

const SUBCOMMANDS = ["devices", "ios", "android"] as const;
type CaptureSubcommand = (typeof SUBCOMMANDS)[number];
const CAPTURE_SUBCOMMANDS: readonly CaptureSubcommand[] = ["ios", "android"];

const FLAG_SCOPES: Record<string, readonly CaptureSubcommand[]> = {
  json: ["devices"],
  udid: ["ios"],
  serial: ["android"],
  locale: CAPTURE_SUBCOMMANDS,
  name: CAPTURE_SUBCOMMANDS,
  device: CAPTURE_SUBCOMMANDS,
  layout: CAPTURE_SUBCOMMANDS,
  refresh: CAPTURE_SUBCOMMANDS,
  project: CAPTURE_SUBCOMMANDS,
  "store-specs": CAPTURE_SUBCOMMANDS,
};

/** One path segment: it becomes a directory or file name in the import layout and the capture key. */
const SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/u;

export type CaptureAction =
  | { kind: "devices"; json: boolean }
  | {
    kind: "ios";
    projectPath: string;
    locale: string;
    name: string;
    udid?: string;
    device?: SimulatorDevice;
    layout?: string;
    refresh: boolean;
    storeSpecsPath?: string;
  }
  | {
    kind: "android";
    projectPath: string;
    locale: string;
    name: string;
    serial?: string;
    device?: AndroidOutputDevice;
    layout?: string;
    refresh: boolean;
    storeSpecsPath?: string;
  };

function requireSegment(flags: Record<string, string>, flag: "locale" | "name"): string {
  const raw = flags[flag];
  if (raw === undefined) throw new Error(`capture needs --${flag}\n${CAPTURE_USAGE}`);
  const value = flag === "name" ? raw.replace(/\.png$/iu, "") : raw;
  if (!SEGMENT.test(value)) {
    throw new Error(
      `--${flag} "${raw}" must be 1-64 letters, digits, dots, hyphens, or underscores, `
        + "starting and ending with a letter or digit",
    );
  }
  return value;
}

function parseDevice<T extends string>(value: string | undefined, allowed: readonly T[], target: string): T | undefined {
  if (value === undefined) return undefined;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`--device ${value} is not ${target} output family; use one of: ${allowed.join(", ")}`);
}

function requireIdentifier(flags: Record<string, string>, flag: "udid" | "serial"): string | undefined {
  const value = flags[flag];
  if (value === undefined) return undefined;
  // A UDID or serial is passed as its own argv entry, never through a shell; this only refuses
  // values adb or simctl would read as an option or that cannot name a device.
  if (!value.trim() || value.startsWith("-") || /[\0\r\n]/u.test(value)) {
    throw new Error(`--${flag} "${value}" is not a device ${flag === "udid" ? "UDID" : "serial"}`);
  }
  return value;
}

export function resolveCaptureAction(args: readonly string[], flags: Record<string, string>): CaptureAction {
  const [subcommand] = args;
  if (!subcommand) throw new Error(CAPTURE_USAGE);
  if (!(SUBCOMMANDS as readonly string[]).includes(subcommand)) {
    throw new Error(`Unknown capture subcommand: ${subcommand}\n${CAPTURE_USAGE}`);
  }
  rejectExtraArguments(args, 1);
  rejectFlagsOutsideSubcommand("capture", subcommand, flags, FLAG_SCOPES);
  if (subcommand === "devices") return { kind: "devices", json: flags.json === "true" };
  const common = {
    projectPath: resolveProjectPath(flags),
    locale: requireSegment(flags, "locale"),
    name: requireSegment(flags, "name"),
    refresh: flags.refresh === "true",
    ...(flags.layout ? { layout: flags.layout } : {}),
    ...(flags["store-specs"] ? { storeSpecsPath: resolve(flags["store-specs"]) } : {}),
  };
  if (subcommand === "ios") {
    const udid = requireIdentifier(flags, "udid");
    const device = parseDevice(flags.device, SIMULATOR_DEVICES, "an iOS Simulator");
    return { kind: "ios", ...common, ...(udid ? { udid } : {}), ...(device ? { device } : {}) };
  }
  const serial = requireIdentifier(flags, "serial");
  const device = parseDevice(flags.device, ANDROID_DEVICES, "an Android");
  return { kind: "android", ...common, ...(serial ? { serial } : {}), ...(device ? { device } : {}) };
}

export interface CaptureCommandResult {
  output: string;
  warnings: string[];
}

// Device listing -------------------------------------------------------------------------------

interface DeviceListing {
  ios: { available: boolean; reason?: string; simulators: BootedSimulator[] };
  android: {
    available: boolean;
    reason?: string;
    devices: Array<AndroidDevice & { device?: AndroidOutputDevice; deviceCandidates?: readonly AndroidOutputDevice[] }>;
  };
}

async function listDevices(context: CaptureContext): Promise<DeviceListing> {
  const listing: DeviceListing = {
    ios: { available: false, simulators: [] },
    android: { available: false, devices: [] },
  };
  try {
    listing.ios = { available: true, simulators: await listBootedSimulators(context) };
  } catch (error) {
    if (!(error instanceof DeviceCaptureError)) throw error;
    listing.ios.reason = error.message;
  }
  const adb = new AdbClient(context);
  try {
    const devices = await adb.listDevices();
    listing.android = { available: true, devices: [] };
    for (const device of devices) {
      if (androidStateProblem(device)) {
        listing.android.devices.push(device);
        continue;
      }
      let characteristics: string;
      try {
        characteristics = await adb.characteristics(device.serial);
      } catch (error) {
        // One device that stops answering must not hide the others; it lists without a hint.
        if (!(error instanceof DeviceCaptureError)) throw error;
        listing.android.devices.push(device);
        continue;
      }
      const inference = inferAndroidDevice(characteristics);
      listing.android.devices.push(inference.kind === "inferred"
        ? { ...device, device: inference.device }
        : { ...device, deviceCandidates: inference.candidates });
    }
  } catch (error) {
    if (!(error instanceof DeviceCaptureError)) throw error;
    listing.android.reason = error.message;
  }
  return listing;
}

function formatListing(listing: DeviceListing): string {
  const lines = ["iOS Simulator (booted):"];
  if (!listing.ios.available) lines.push(`  unavailable: ${listing.ios.reason}`);
  else if (listing.ios.simulators.length === 0) lines.push("  none booted");
  for (const simulator of listing.ios.simulators) {
    const device = simulator.device ? `--device ${simulator.device}` : "--device required";
    lines.push(`  ${simulator.udid}  ${simulator.name} (${simulator.runtime})  ${device}`);
  }
  lines.push("Android (adb):");
  if (!listing.android.available) lines.push(`  unavailable: ${listing.android.reason}`);
  else if (listing.android.devices.length === 0) lines.push("  none connected");
  for (const device of listing.android.devices) {
    const label = device.model ?? device.product ?? "";
    const hint = device.device
      ? `--device ${device.device}`
      : device.deviceCandidates
        ? `--device ${device.deviceCandidates.join(" or ")}`
        : device.state;
    lines.push(`  ${device.serial}  ${label ? `${label}  ` : ""}${hint}`);
  }
  return lines.join("\n");
}

// Capture --------------------------------------------------------------------------------------

function selectSimulator(simulators: readonly BootedSimulator[], udid: string | undefined): BootedSimulator {
  const booted = simulators.map(({ udid: id, name }) => `${id} (${name})`).join(", ");
  if (udid !== undefined) {
    const match = simulators.find((simulator) => simulator.udid.toLowerCase() === udid.toLowerCase());
    if (match) return match;
    throw new DeviceCaptureError(
      `No booted simulator has UDID ${udid}. Boot it with \`xcrun simctl boot ${udid}\`.`
        + (booted ? ` Booted: ${booted}.` : ""),
    );
  }
  if (simulators.length === 1) return simulators[0]!;
  if (simulators.length === 0) {
    throw new DeviceCaptureError(
      "No iOS Simulator is booted. Start one from Xcode or with `open -a Simulator`, then try again.",
    );
  }
  throw new DeviceCaptureError(`More than one simulator is booted; pass --udid <udid>. Booted: ${booted}.`);
}

function selectAndroidDevice(devices: readonly AndroidDevice[], serial: string | undefined): AndroidDevice {
  if (serial !== undefined) {
    const match = devices.find((device) => device.serial === serial);
    if (!match) {
      const listed = devices.map((device) => device.serial).join(", ");
      throw new DeviceCaptureError(`adb lists no device ${serial}.${listed ? ` Connected: ${listed}.` : ""}`);
    }
    const problem = androidStateProblem(match);
    if (problem) throw new DeviceCaptureError(problem);
    return match;
  }
  const ready = devices.filter((device) => !androidStateProblem(device));
  if (ready.length === 1) return ready[0]!;
  if (ready.length > 1) {
    throw new DeviceCaptureError(
      `More than one Android device is connected; pass --serial <serial>. Ready: ${ready.map((device) => device.serial).join(", ")}.`,
    );
  }
  const blocked = devices.map(androidStateProblem).filter((problem): problem is string => problem !== undefined);
  if (blocked.length > 0) throw new DeviceCaptureError(blocked.join("\n"));
  throw new DeviceCaptureError(
    "No Android device or emulator is connected. Start an emulator or connect a device with USB "
      + "debugging enabled, then check `screenshots capture devices`.",
  );
}

interface PreparedTarget {
  projectPath: string;
  storeSpecs: StoreSpecs;
  layoutId: string;
  layoutName: string;
  locales: string[];
}

/** Everything that can fail without a device is checked before the device is touched. */
async function prepareTarget(
  action: Exclude<CaptureAction, { kind: "devices" }>,
  defaultStoreSpecsPath: string,
): Promise<PreparedTarget> {
  const projectPath = await resolveExistingProjectPath(action.projectPath);
  const storeSpecsPath = action.storeSpecsPath ?? defaultStoreSpecsPath;
  const [storeSpecs, { project }] = await Promise.all([
    readFile(storeSpecsPath, "utf8").then((text) => parseStoreSpecs(JSON.parse(text))),
    loadProjectSnapshot(projectPath),
  ]);
  const layout = resolveMutationLayout(project, action.layout);
  const locales = [...new Set(layout.screens.map((screen) => screen.locale))].sort();
  return { projectPath, storeSpecs, layoutId: layout.id, layoutName: layout.name, locales };
}

function summarize(result: ImportCapturesResult, captureKey: string): string {
  if (!result.refresh) return `Imported ${result.imported} screenshot${result.imported === 1 ? "" : "s"}`;
  const { captures, references, unchanged, unmatched } = result.refresh;
  if (unmatched > 0) {
    return `No screen in this layout uses capture "${captureKey}"; nothing refreshed. Run without --refresh to add it.`;
  }
  if (unchanged > 0) return `Capture "${captureKey}" is unchanged; nothing refreshed`;
  return `Refreshed ${captures} capture${captures === 1 ? "" : "s"} (${references} reference${references === 1 ? "" : "s"})`;
}

async function importCapture(
  action: Exclude<CaptureAction, { kind: "devices" }>,
  target: PreparedTarget,
  placement: { platform: "apple"; device: SimulatorDevice } | { platform: "android"; device: AndroidOutputDevice },
  source: string,
  bytes: Uint8Array,
): Promise<CaptureCommandResult> {
  const relativePath = `${placement.platform}/${placement.device}/${action.locale}/${action.name}.png`;
  const { width, height } = inspectPng(Buffer.from(bytes));
  const result = await importCaptureFiles({
    projectPath: target.projectPath,
    files: [{ relativePath, bytes }],
    layout: target.layoutId,
    ...(action.refresh ? { refresh: true } : {}),
  }, { storeSpecs: target.storeSpecs });
  const warnings = [...result.warnings];
  if (target.locales.length > 0 && !target.locales.includes(action.locale)) {
    warnings.unshift(
      `Locale "${action.locale}" is new in layout "${target.layoutName}" (it has ${target.locales.join(", ")})`,
    );
  }
  const captureKey = captureImportKey({ ...placement, locale: action.locale, filename: `${action.name}.png` });
  return {
    output: [`Captured ${source} as ${relativePath} (${width}×${height})`, summarize(result, captureKey)].join("\n"),
    warnings,
  };
}

async function captureIos(
  action: Extract<CaptureAction, { kind: "ios" }>,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  // Refuse a non-Mac before reading the project, so the message names the real limit.
  if (context.platform !== "darwin") throw new SimulatorUnsupportedError(context.platform);
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  const simulator = selectSimulator(await listBootedSimulators(context), action.udid);
  const device = action.device ?? simulator.device;
  if (!device) {
    throw new DeviceCaptureError(
      `Cannot tell which output family ${simulator.name} is; pass --device <${SIMULATOR_DEVICES.join("|")}>`,
    );
  }
  const bytes = await captureSimulatorScreen(context, simulator.udid);
  return importCapture(action, target, { platform: "apple", device }, `${simulator.name} (${simulator.udid})`, bytes);
}

async function captureAndroid(
  action: Extract<CaptureAction, { kind: "android" }>,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  const adb = new AdbClient(context);
  const selected = selectAndroidDevice(await adb.listDevices(), action.serial);
  let device = action.device;
  if (!device) {
    const inference = inferAndroidDevice(await adb.characteristics(selected.serial));
    if (inference.kind === "ambiguous") {
      throw new DeviceCaptureError(
        `${selected.serial} is a tablet; pass --device ${inference.candidates.join(" or ")} for its store screenshot class`,
      );
    }
    device = inference.device;
  }
  const bytes = await adb.captureScreen(selected.serial);
  const label = selected.model ? `${selected.model} (${selected.serial})` : selected.serial;
  return importCapture(action, target, { platform: "android", device }, label, bytes);
}

export async function runCaptureCommand(
  args: readonly string[],
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
  context: CaptureContext,
): Promise<CaptureCommandResult> {
  const action = resolveCaptureAction(args, flags);
  switch (action.kind) {
    case "devices": {
      const listing = await listDevices(context);
      return { output: action.json ? JSON.stringify(listing, null, 2) : formatListing(listing), warnings: [] };
    }
    case "ios":
      return captureIos(action, context, defaultStoreSpecsPath);
    case "android":
      return captureAndroid(action, context, defaultStoreSpecsPath);
  }
}
