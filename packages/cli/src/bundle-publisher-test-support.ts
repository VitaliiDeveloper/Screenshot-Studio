// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import { promisify } from "node:util";
import type { BundleEntry } from "@screenshot-studio/core/export";

export const execFileAsync = promisify(execFile);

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
