// SPDX-License-Identifier: Apache-2.0
import type { Project } from "@screenshot-studio/core/model";
import { makeTempRoot } from "@screenshot-studio/core/test-support";

/** Shared fixtures for the `project-io` tests. */

export async function temporaryDirectory(): Promise<string> {
  const directory = await makeTempRoot("screenshot-studio-project-io-");
  return directory;
}

export function sampleProject(): Project {
  return {
    meta: { name: "CLI Project", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [
      {
        id: "default",
        name: "Default",
        mode: "isolated",
        screens: [
          {
            id: "hero",
            name: "Hero",
            platform: "apple",
            device: "iphone",
            locale: "en",
            direction: "ltr",
            artboard: { width: 1320, height: 2868 },
            background: { type: "solid", color: "#101827" },
            elements: [],
          },
        ],
      },
    ],
  };
}
