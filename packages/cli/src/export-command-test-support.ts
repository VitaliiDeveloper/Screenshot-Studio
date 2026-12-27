// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { makeTempRoot } from "@screenshot-studio/core/test-support";
import type { ExportCommandDependencies } from "./export-command.js";

/** Shared fixtures for the `runExportCommand` tests. */

export const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));

/** A text layer whose highlight edges fall inside a Hebrew word on an LTR screen, which export refuses. */
export const unplaceableHighlight = {
  id: "headline", type: "text", x: 0, y: 0, width: 600, height: 200,
  content: "Shop שלום now", fontFamily: "Screenshot Studio Sans", weight: 400, size: 48, color: "#FFFFFF",
  fragments: [{ start: 6, end: 8, color: "#FFD60A" }],
};

export async function projectFixture(): Promise<{ root: string; path: string; bytes: string }> {
  const root = await makeTempRoot("export-command-");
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
