// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Project } from "@screenshot-studio/core/model";

/** Shared fixtures for the `project-io` tests. */

const temporaryRoots: string[] = [];

export async function cleanupTemporaryRoots(): Promise<void> {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

export async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "screenshot-studio-project-io-"));
  temporaryRoots.push(directory);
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
