// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { resolve } from "node:path";
import { captureImportKey } from "@screenshot-studio/core/capture-import";
import { rejectExtraArguments, rejectFlagsOutsideSubcommand } from "./command-flags.js";
import {
  ANDROID_DEVICES,
  SIMULATOR_DEVICES,
  type AndroidOutputDevice,
  type SimulatorDevice,
} from "./device-capture.js";
import { resolveProjectPath } from "./project-io.js";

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

/** What every capturing subcommand reads, whichever platform it captures from. */
export interface CaptureRequest {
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

export type IosCaptureAction = CaptureRequest & {
  kind: "ios";
  udids?: string[];
  /** One family per selected simulator, in `udids` order. */
  devices?: SimulatorDevice[];
};

export type AndroidCaptureAction = CaptureRequest & {
  kind: "android";
  serials?: string[];
  /** One family per selected device, in `serials` order. */
  devices?: AndroidOutputDevice[];
};

export type CaptureAction = { kind: "devices"; json: boolean } | IosCaptureAction | AndroidCaptureAction;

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
