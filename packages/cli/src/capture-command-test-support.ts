// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { vi } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import type { CaptureContext, ProcessResult, RunProcess } from "./device-capture.js";

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

export const STORE_SPECS_PATH = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const temporaryRoots: string[] = [];

/**
 * Removes every folder made by `temporaryFolder`; call it in `afterEach`. Windows can briefly hold
 * fresh temp files open (indexing, antivirus): retry instead of failing.
 */
export async function cleanupTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}

export async function temporaryFolder(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(dir);
  return dir;
}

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

export async function projectFolder(): Promise<{ dir: string; projectPath: string }> {
  const dir = await temporaryFolder("screenshot-studio-capture-");
  const projectPath = join(dir, "app-store-screenshots.json");
  await writeFile(projectPath, `${JSON.stringify(sampleProject(), null, 2)}\n`, "utf8");
  return { dir, projectPath };
}

export async function readProject(projectPath: string): Promise<Project> {
  return JSON.parse(await readFile(projectPath, "utf8")) as Project;
}

export function png(color: string, width = 9, height = 16): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
}

export function ok(stdout: string | Buffer = ""): ProcessResult {
  return { code: 0, signal: null, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout), stderr: "" };
}

export function androidRun(options: {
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

export function screencapSerials(run: ReturnType<typeof androidRun>): string[] {
  return run.mock.calls.filter(([, args]) => args.includes("screencap")).map(([, args]) => args[1]!);
}

export function simulatorRun(screen: Buffer, devices: object[]) {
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

export function context(run: RunProcess, platform: NodeJS.Platform = "linux", extra: Partial<CaptureContext> = {}): CaptureContext {
  return { run, platform, env: {}, ...extra };
}

export function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}
