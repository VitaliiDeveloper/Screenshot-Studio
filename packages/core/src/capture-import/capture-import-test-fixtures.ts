// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { Project, type Project as ProjectModel } from "@screenshot-studio/core/model";
import type { CaptureImportInputFile } from "./index.js";

/** A small square PNG: it fits no phone export size, so discovery gives each capture a size warning. */
export const png = new Uint8Array(await readFile(new URL(
  "../../../../fixtures/regressions/screenshot-parity/assets/shot.png",
  import.meta.url,
)));

export function file(relativePath: string, bytes: Uint8Array = png): CaptureImportInputFile {
  return { relativePath, bytes };
}

export function sampleProject(): ProjectModel {
  return Project.parse({
    meta: { name: "Import Project", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default",
      name: "Feature campaign",
      mode: "isolated",
      screens: [{
        id: "apple-iphone-en-01",
        name: "Existing hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1320, height: 2868 },
        background: { type: "solid", color: "#101827" },
        elements: [],
      }],
    }],
  });
}
