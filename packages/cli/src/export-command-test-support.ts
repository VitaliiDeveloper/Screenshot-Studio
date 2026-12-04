// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import type { ExportCommandDependencies } from "./export-command.js";

/** Shared fixtures for the `runExportCommand` tests. */

// Each scenario chains several locked, fsync'd project writes: well under a second idle, but
// several seconds on Windows while the full suite saturates disk and CPU.
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;

export const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const temporaryRoots: string[] = [];

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
export async function cleanupTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}

export async function workspace(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

export async function projectFixture(): Promise<{ root: string; path: string; bytes: string }> {
  const root = await workspace("export-command-");
  const path = join(root, "app-store-screenshots.json");
  const bytes = `${JSON.stringify({
    meta: { name: "Export", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "launch",
    layouts: [{
      id: "launch", name: "Launch", mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1206, height: 2622 },
        background: { type: "solid", color: "#111111" },
        elements: [],
      }],
    }, {
      id: "feature", name: "Feature", mode: "connected",
      screens: [{
        id: "hero",
        name: "Feature Hero",
        platform: "android",
        device: "phone",
        locale: "uk",
        direction: "ltr",
        artboard: { width: 1080, height: 1920 },
        background: { type: "solid", color: "#222222" },
        elements: [],
      }],
    }],
  })}\n`;
  await writeFile(path, bytes, "utf8");
  return { root, path, bytes };
}

export function commandDependencies(
  exportScreenToPng: NonNullable<ExportCommandDependencies["exportScreenToPng"]>,
) {
  const stop = vi.fn(async () => undefined);
  const server = {
    url: "http://localhost:4000",
    exited: new Promise<Error>(() => undefined),
    stop,
  };
  const log = vi.fn<(message: string) => void>();
  return {
    dependencies: {
      startWebServer: vi.fn(async () => server),
      exportScreenToPng,
      log,
    } satisfies ExportCommandDependencies,
    stop,
    log,
  };
}
