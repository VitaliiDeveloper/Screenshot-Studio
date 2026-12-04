// SPDX-License-Identifier: Apache-2.0
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { BundleEntry } from "@screenshot-studio/core/export";

const temporaryRoots: string[] = [];
export const execFileAsync = promisify(execFile);

// Each scenario stages, fsyncs, and publishes several output files and a zip: well under a second
// idle, but several seconds on Windows while the full suite saturates disk and CPU.
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

/** Windows can briefly hold fresh temp files open (indexing, antivirus), so removal retries. */
export async function cleanupTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}

export async function workspace(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

/** The staging directories in `outDir`; a failed publication leaves one behind as recovery data. */
export async function stagingDirectories(outDir: string): Promise<string[]> {
  return (await readdir(outDir)).filter((name) => name.startsWith(".screenshot-studio-stage-"));
}

export function pngBytes(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWPgEpFrAAABJQC9HDa67AAAAABJRU5ErkJggg==",
    "base64",
  );
}

export const entries = [
  {
    screen: { id: "s1", artboard: { width: 1, height: 1 } },
    target: { id: "one", width: 1, height: 1 },
    relativePath: "apple/iphone/en/01-one-one.png",
  },
  {
    screen: { id: "s2", artboard: { width: 1, height: 1 } },
    target: { id: "two", width: 1, height: 1 },
    relativePath: "android/phone/uk/02-two-two.png",
  },
] as unknown as BundleEntry[];
