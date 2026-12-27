// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { join } from "node:path";
import type { Project } from "@screenshot-studio/core/model";
import { makeTempRoot } from "@screenshot-studio/core/test-support";

/** Shared fixtures for the `project-file` tests. */

export function project(name = "Snapshot"): Project {
  return {
    meta: { name, schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 1320, height: 2868 },
        background: { type: "solid", color: "#FFFFFF" },
        elements: [],
      }],
    }],
  };
}

export async function workspace(prefix: string): Promise<{ directory: string; projectPath: string }> {
  const directory = await makeTempRoot(prefix);
  return { directory, projectPath: join(directory, "app-store-screenshots.json") };
}
