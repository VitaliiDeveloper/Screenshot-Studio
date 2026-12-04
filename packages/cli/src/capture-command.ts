// SPDX-License-Identifier: Apache-2.0
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { captureImportKey } from "@screenshot-studio/core/capture-import";
import { inspectPng, parseStoreSpecs, type StoreSpecs } from "@screenshot-studio/core/export";
import { projectMutationLockPath, resolveExistingProjectPath } from "@screenshot-studio/core/storage";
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
import { publishFileSafely } from "./safe-file-publisher.js";

const CAPTURE_OPTIONS = "[--device <device>[,...]] [--delay <seconds>] [--save-raw <dir>] [--layout <id-or-name>] [--refresh]";

export const CAPTURE_USAGE = [
  "Usage: screenshots capture devices [--json]",
  `       screenshots capture ios --locale <locale> --name <name>[,...] [--udid <udid>[,...]] ${CAPTURE_OPTIONS}`,
  `       screenshots capture android --locale <locale> --name <name>[,...] [--serial <serial>[,...]] ${CAPTURE_OPTIONS}`,
  `iOS devices: ${SIMULATOR_DEVICES.join(", ")}. Android devices: ${ANDROID_DEVICES.join(", ")}.`,
  "Each capture imports as <platform>/<device>/<locale>/<name>.png, like `screenshots import`.",
  "Several names capture one screen each, waiting --delay seconds before each; several devices are captured together,",
  "each into its own family: --device then lists one family per --udid or --serial entry, in the same order.",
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
  delay: CAPTURE_SUBCOMMANDS,
  "save-raw": CAPTURE_SUBCOMMANDS,
  layout: CAPTURE_SUBCOMMANDS,
  refresh: CAPTURE_SUBCOMMANDS,
  project: CAPTURE_SUBCOMMANDS,
  "store-specs": CAPTURE_SUBCOMMANDS,
};

/** One path segment: it becomes a directory or file name in the import layout and the capture key. */
const SEGMENT = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/u;
/** Long enough to walk through a few screens by hand, short enough to catch a value in milliseconds. */
export const MAX_CAPTURE_DELAY_SECONDS = 600;

interface CaptureRequest {
  projectPath: string;
  locale: string;
  /** Capture names in order; each is one screen and one import file per device. */
  names: string[];
  /** Seconds to wait before each name is captured, so the screen can be changed between captures. */
  delaySeconds?: number;
  /** Directory that keeps every original PNG at its import path. */
  saveRawDir?: string;
  layout?: string;
  refresh: boolean;
  storeSpecsPath?: string;
}

export type CaptureAction =
  | { kind: "devices"; json: boolean }
  | (CaptureRequest & {
    kind: "ios";
    udids?: string[];
    /** One family per selected simulator, in `udids` order. */
    devices?: SimulatorDevice[];
  })
  | (CaptureRequest & {
    kind: "android";
    serials?: string[];
    /** One family per selected device, in `serials` order. */
    devices?: AndroidOutputDevice[];
  });

/** Splits a comma-separated flag value, refusing empty entries so a stray comma is not ignored. */
function listFlag(flags: Record<string, string>, flag: string): string[] | undefined {
  const raw = flags[flag];
  if (raw === undefined) return undefined;
  const values = raw.split(",").map((value) => value.trim());
  if (values.some((value) => value === "")) throw new Error(`--${flag} "${raw}" has an empty entry`);
  return values;
}

function requireLocale(flags: Record<string, string>): string {
  const raw = flags.locale;
  if (raw === undefined) throw new Error(`capture needs --locale\n${CAPTURE_USAGE}`);
  return requireSegment("locale", raw, raw);
}

function requireSegment(flag: "locale" | "name", value: string, raw: string): string {
  if (!SEGMENT.test(value)) {
    throw new Error(
      `--${flag} "${raw}" must be 1-64 letters, digits, dots, hyphens, or underscores, `
        + "starting and ending with a letter or digit",
    );
  }
  return value;
}

/** Names become capture keys; two names with one key would import over each other. */
function requireNames(flags: Record<string, string>, locale: string): string[] {
  const raw = listFlag(flags, "name");
  if (raw === undefined) throw new Error(`capture needs --name\n${CAPTURE_USAGE}`);
  const byKey = new Map<string, string>();
  return raw.map((entry) => {
    const name = requireSegment("name", entry.replace(/\.png$/iu, ""), entry);
    const key = captureImportKey({ platform: "android", device: "phone", locale, filename: `${name}.png` });
    const first = byKey.get(key);
    if (first !== undefined) {
      throw new Error(`--name lists "${first}" and "${name}", which share one capture key; give each screen a distinct name`);
    }
    byKey.set(key, name);
    return name;
  });
}

function parseDelay(flags: Record<string, string>, names: readonly string[]): number | undefined {
  const raw = flags.delay;
  if (raw === undefined) {
    if (names.length > 1) {
      throw new Error(
        `--name lists ${names.length} screens; pass --delay <seconds> to get time to open each screen before it is captured`,
      );
    }
    return undefined;
  }
  const seconds = /^\d+(?:\.\d+)?$/u.test(raw) ? Number(raw) : Number.NaN;
  if (!(seconds <= MAX_CAPTURE_DELAY_SECONDS)) {
    throw new Error(`--delay "${raw}" must be a number of seconds from 0 to ${MAX_CAPTURE_DELAY_SECONDS}`);
  }
  return seconds;
}

/**
 * `--device` names the output family of each selected device: one family for the single device a run
 * captures without identifiers or with one, or one per `--udid`/`--serial` entry in the same order.
 * One family for several devices would give every capture of a name the same import path.
 */
function parseDevices<T extends string>(
  flags: Record<string, string>,
  allowed: readonly T[],
  target: string,
  selected: number | undefined,
  selector: "udid" | "serial",
): T[] | undefined {
  const values = listFlag(flags, "device");
  if (values === undefined) return undefined;
  for (const value of values) {
    if (!(allowed as readonly string[]).includes(value)) {
      throw new Error(`--device ${value} is not ${target} output family; use one of: ${allowed.join(", ")}`);
    }
  }
  const devices = selected ?? 1;
  if (values.length !== devices) {
    throw new Error(devices === 1
      ? `--device lists ${values.length} families for 1 device; pass one family, or select several devices with --${selector} and pass one family per entry`
      : `--device lists ${values.length} ${values.length === 1 ? "family" : "families"} for ${devices} devices; `
        + `pass one family per --${selector} entry, in the same order`);
  }
  const repeated = values.find((value, index) => values.indexOf(value) !== index);
  if (repeated !== undefined) {
    throw new Error(
      `--device lists ${repeated} for more than one device; one run imports one capture per family, locale, and name. `
        + "Capture them in separate runs under different --name values.",
    );
  }
  return values as T[];
}

function requireIdentifiers(flags: Record<string, string>, flag: "udid" | "serial"): string[] | undefined {
  const values = listFlag(flags, flag);
  if (values === undefined) return undefined;
  const seen = new Set<string>();
  for (const value of values) {
    // A UDID or serial is passed as its own argv entry, never through a shell; this only refuses
    // values adb or simctl would read as an option or that cannot name a device.
    if (value.startsWith("-") || /[\0\r\n]/u.test(value)) {
      throw new Error(`--${flag} "${value}" is not a device ${flag === "udid" ? "UDID" : "serial"}`);
    }
    // Simulator UDIDs match without case; adb serials are exact.
    const identity = flag === "udid" ? value.toLowerCase() : value;
    if (seen.has(identity)) throw new Error(`--${flag} lists ${value} more than once`);
    seen.add(identity);
  }
  return values;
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
  const locale = requireLocale(flags);
  const names = requireNames(flags, locale);
  const delaySeconds = parseDelay(flags, names);
  const common: CaptureRequest = {
    projectPath: resolveProjectPath(flags),
    locale,
    names,
    refresh: flags.refresh === "true",
    ...(delaySeconds !== undefined ? { delaySeconds } : {}),
    ...(flags["save-raw"] ? { saveRawDir: resolve(flags["save-raw"]) } : {}),
    ...(flags.layout ? { layout: flags.layout } : {}),
    ...(flags["store-specs"] ? { storeSpecsPath: resolve(flags["store-specs"]) } : {}),
  };
  if (subcommand === "ios") {
    const udids = requireIdentifiers(flags, "udid");
    const devices = parseDevices(flags, SIMULATOR_DEVICES, "an iOS Simulator", udids?.length, "udid");
    return { kind: "ios", ...common, ...(udids ? { udids } : {}), ...(devices ? { devices } : {}) };
  }
  const serials = requireIdentifiers(flags, "serial");
  const devices = parseDevices(flags, ANDROID_DEVICES, "an Android", serials?.length, "serial");
  return { kind: "android", ...common, ...(serials ? { serials } : {}), ...(devices ? { devices } : {}) };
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
  /** `--save-raw`: the canonical publication root, and the directory as the user named it for messages. */
  raw?: { root: string; display: string };
}

/** Resolves links in the longest existing prefix, so a not-yet-created directory compares canonically. */
async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = dirname(path);
    return parent === path ? path : join(await canonicalPath(parent), basename(path));
  }
}

/** `path.relative` compares without case on Windows, where the filesystem does too. */
function isSameOrInside(root: string, path: string): boolean {
  const relation = relative(root, path);
  return relation === "" || (relation !== ".." && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

/**
 * Raw PNGs are user output: they must never land among the project's managed resources. Both sides
 * compare canonically, so a linked `assets` directory or a differently cased path cannot slip past.
 */
async function resolveRawRoot(projectPath: string, directory: string): Promise<string> {
  const root = await canonicalPath(directory);
  const assets = await canonicalPath(join(dirname(projectPath), "assets"));
  const managed = [projectPath, projectMutationLockPath(projectPath)];
  if (managed.some((path) => relative(path, root) === "") || isSameOrInside(assets, root)) {
    throw new Error(`--save-raw must not be the project document, its lock file, or inside project assets: ${directory}`);
  }
  const existing = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing && !existing.isDirectory()) throw new Error(`--save-raw ${directory} is not a directory`);
  return root;
}

/** Everything that can fail without a device is checked before the device is touched. */
async function prepareTarget(
  action: Exclude<CaptureAction, { kind: "devices" }>,
  defaultStoreSpecsPath: string,
): Promise<PreparedTarget> {
  const projectPath = await resolveExistingProjectPath(action.projectPath);
  const storeSpecsPath = action.storeSpecsPath ?? defaultStoreSpecsPath;
  const [storeSpecs, { project }, rawRoot] = await Promise.all([
    readFile(storeSpecsPath, "utf8").then((text) => parseStoreSpecs(JSON.parse(text))),
    loadProjectSnapshot(projectPath),
    action.saveRawDir === undefined ? undefined : resolveRawRoot(projectPath, action.saveRawDir),
  ]);
  const layout = resolveMutationLayout(project, action.layout);
  const locales = [...new Set(layout.screens.map((screen) => screen.locale))].sort();
  return {
    projectPath,
    storeSpecs,
    layoutId: layout.id,
    layoutName: layout.name,
    locales,
    ...(rawRoot !== undefined && action.saveRawDir !== undefined
      ? { raw: { root: rawRoot, display: action.saveRawDir } }
      : {}),
  };
}

type Placement = { platform: "apple"; device: SimulatorDevice } | { platform: "android"; device: AndroidOutputDevice };

/** One selected device, resolved to its output family before any screen is captured. */
interface CaptureSource {
  label: string;
  placement: Placement;
  capture(): Promise<Uint8Array>;
}

interface Capture {
  relativePath: string;
  bytes: Uint8Array;
  line: string;
}

function importPath(placement: Placement, locale: string, name: string): string {
  return `${placement.platform}/${placement.device}/${locale}/${name}.png`;
}

/**
 * Two devices of one family would produce the same import path, and so the same capture key, for
 * every name. Import refuses that; saying so here keeps it from costing a round of captures. A
 * `--device` list is already distinct, so this catches families inferred from the devices.
 */
function assertDistinctPlacements(sources: readonly CaptureSource[]): void {
  const byPlacement = new Map<string, string>();
  for (const { label, placement } of sources) {
    const family = `${placement.platform}/${placement.device}`;
    const first = byPlacement.get(family);
    if (first !== undefined) {
      throw new DeviceCaptureError(
        `${first} and ${label} both capture as ${family}; one run imports one capture per family, locale, `
          + "and name. Capture them in separate runs under different --name values.",
      );
    }
    byPlacement.set(family, label);
  }
}

/** The raw copy is create-only; refusing up front keeps an earlier original from being replaced. */
async function assertRawPathsFree(raw: { root: string; display: string }, relativePaths: readonly string[]): Promise<void> {
  for (const relativePath of relativePaths) {
    const segments = relativePath.split("/");
    const exists = await lstat(join(raw.root, ...segments)).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    });
    if (exists) {
      throw new Error(
        `--save-raw would replace ${join(raw.display, ...segments)}; choose another directory or move the existing file`,
      );
    }
  }
}

function appendNote(error: unknown, note: string): void {
  if (error instanceof Error) error.message = `${error.message}\n${note}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function summarize(result: ImportCapturesResult, captureKeys: readonly string[]): string {
  if (!result.refresh) return `Imported ${plural(result.imported, "screenshot")}`;
  const { captures, references, unchanged, unmatched } = result.refresh;
  if (captureKeys.length === 1) {
    if (unmatched > 0) {
      return `No screen in this layout uses capture "${captureKeys[0]}"; nothing refreshed. Run without --refresh to add it.`;
    }
    if (unchanged > 0) return `Capture "${captureKeys[0]}" is unchanged; nothing refreshed`;
  }
  const parts = [`Refreshed ${plural(captures, "capture")} (${plural(references, "reference")})`];
  if (unchanged > 0) parts.push(`${unchanged} unchanged`);
  // Import warnings name each unused capture and how to add it.
  if (unmatched > 0) parts.push(`${unmatched} not used by any screen in this layout`);
  return parts.join("; ");
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Captures every name on every source, then imports the whole batch in one transaction, so a run
 * either adds all of its screens or none. With `--save-raw`, each original is published the moment
 * it is captured, so a later failure never loses a capture that was already taken.
 */
async function captureAndImport(
  action: Exclude<CaptureAction, { kind: "devices" }>,
  target: PreparedTarget,
  sources: readonly CaptureSource[],
  context: CaptureContext,
): Promise<CaptureCommandResult> {
  assertDistinctPlacements(sources);
  if (target.raw !== undefined) {
    await assertRawPathsFree(target.raw, action.names.flatMap((name) => (
      sources.map(({ placement }) => importPath(placement, action.locale, name))
    )));
  }
  const sleep = context.sleep ?? defaultSleep;
  const labels = sources.map(({ label }) => label).join(", ");
  const captures: Capture[] = [];
  try {
    for (const [index, name] of action.names.entries()) {
      if (action.delaySeconds !== undefined && action.delaySeconds > 0) {
        context.notify?.(
          `[${index + 1}/${action.names.length}] Show "${name}" on ${labels}; capturing in ${action.delaySeconds} s`,
        );
        await sleep(action.delaySeconds * 1000);
      }
      for (const source of sources) {
        const bytes = await source.capture();
        const relativePath = importPath(source.placement, action.locale, name);
        if (target.raw !== undefined) {
          await publishFileSafely({ root: target.raw.root, relativePath, bytes });
        }
        const { width, height } = inspectPng(Buffer.from(bytes));
        captures.push({ relativePath, bytes, line: `Captured ${source.label} as ${relativePath} (${width}×${height})` });
      }
    }
  } catch (error) {
    if (captures.length > 0) {
      appendNote(error, target.raw === undefined
        ? `Nothing was imported; the ${plural(captures.length, "capture")} taken before the failure ${captures.length === 1 ? "was" : "were"} discarded.`
        : `Nothing was imported; the ${plural(captures.length, "capture")} taken before the failure ${captures.length === 1 ? "is" : "are"} kept under ${target.raw.display}.`);
    }
    throw error;
  }

  let result: ImportCapturesResult;
  try {
    result = await importCaptureFiles({
      projectPath: target.projectPath,
      files: captures.map(({ relativePath, bytes }) => ({ relativePath, bytes })),
      layout: target.layoutId,
      ...(action.refresh ? { refresh: true } : {}),
    }, { storeSpecs: target.storeSpecs });
  } catch (error) {
    if (target.raw !== undefined) appendNote(error, `The original captures are kept under ${target.raw.display}.`);
    throw error;
  }
  const warnings = [...result.warnings];
  if (target.locales.length > 0 && !target.locales.includes(action.locale)) {
    warnings.unshift(
      `Locale "${action.locale}" is new in layout "${target.layoutName}" (it has ${target.locales.join(", ")})`,
    );
  }
  const captureKeys = action.names.flatMap((name) => sources.map(({ placement }) => (
    captureImportKey({ ...placement, locale: action.locale, filename: `${name}.png` })
  )));
  const lines = captures.map(({ line }) => line);
  if (target.raw !== undefined) {
    lines.push(`Kept ${plural(captures.length, "original")} under ${target.raw.display}`);
  }
  return { output: [...lines, summarize(result, captureKeys)].join("\n"), warnings };
}

async function iosSources(
  action: Extract<CaptureAction, { kind: "ios" }>,
  context: CaptureContext,
): Promise<CaptureSource[]> {
  const booted = await listBootedSimulators(context);
  const selected = action.udids
    ? action.udids.map((udid) => selectSimulator(booted, udid))
    : [selectSimulator(booted, undefined)];
  return selected.map((simulator, index) => {
    const device = action.devices?.[index] ?? simulator.device;
    if (!device) {
      throw new DeviceCaptureError(
        `Cannot tell which output family ${simulator.name} is; pass --device <${SIMULATOR_DEVICES.join("|")}>`
          + (selected.length > 1 ? " (one per --udid entry, in order)" : ""),
      );
    }
    return {
      label: `${simulator.name} (${simulator.udid})`,
      placement: { platform: "apple", device },
      capture: () => captureSimulatorScreen(context, simulator.udid),
    };
  });
}

async function androidSources(
  action: Extract<CaptureAction, { kind: "android" }>,
  context: CaptureContext,
): Promise<CaptureSource[]> {
  const adb = new AdbClient(context);
  const listed = await adb.listDevices();
  const selected = action.serials
    ? action.serials.map((serial) => selectAndroidDevice(listed, serial))
    : [selectAndroidDevice(listed, undefined)];
  const sources: CaptureSource[] = [];
  for (const [index, entry] of selected.entries()) {
    let device = action.devices?.[index];
    if (!device) {
      const inference = inferAndroidDevice(await adb.characteristics(entry.serial));
      if (inference.kind === "ambiguous") {
        throw new DeviceCaptureError(
          `${entry.serial} is a tablet; pass --device ${inference.candidates.join(" or ")} for its store screenshot class`
            + (selected.length > 1 ? " (one per --serial entry, in order)" : ""),
        );
      }
      device = inference.device;
    }
    sources.push({
      label: entry.model ? `${entry.model} (${entry.serial})` : entry.serial,
      placement: { platform: "android", device },
      capture: () => adb.captureScreen(entry.serial),
    });
  }
  return sources;
}

async function captureIos(
  action: Extract<CaptureAction, { kind: "ios" }>,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  // Refuse a non-Mac before reading the project, so the message names the real limit.
  if (context.platform !== "darwin") throw new SimulatorUnsupportedError(context.platform);
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  return captureAndImport(action, target, await iosSources(action, context), context);
}

async function captureAndroid(
  action: Extract<CaptureAction, { kind: "android" }>,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  return captureAndImport(action, target, await androidSources(action, context), context);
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
