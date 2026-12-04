// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ basename: "", code: "" }));

// Only the probe of the pack folder fails; every other path resolves for real.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    realpath: async (...args: Parameters<typeof actual.realpath>) => {
      if (failure.code && String(args[0]).endsWith(failure.basename)) {
        throw Object.assign(new Error(`${failure.code}: simulated realpath failure`), { code: failure.code });
      }
      return actual.realpath(...args);
    },
  };
});

const { exportLayoutPack } = await import("./template-service.js");

const roots: string[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function projectFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "template-access-"));
  roots.push(root);
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, JSON.stringify({
    meta: { name: "Templates", schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [{
        id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
        artboard: { width: 1206, height: 2622 }, background: { type: "solid", color: "#000000" }, elements: [],
      }],
    }],
  }));
  return projectPath;
}


describe("exportLayoutPack canonical out path probe", () => {
  it.each(["EACCES", "ELOOP"])("propagates %s instead of guessing the folder from its parent", async (code) => {
    const projectPath = await projectFile();
    failure.basename = "house";
    failure.code = code;

    await expect(exportLayoutPack(projectPath, "packs/house")).rejects.toMatchObject({ code });
    await expect(readdir(dirname(projectPath))).resolves.not.toContain("packs");
  });

  it("resolves a not-yet-created pack folder through its parent", async () => {
    // The real probe meets ENOENT: neither packs/ nor packs/house exists yet.
    const projectPath = await projectFile();

    await expect(exportLayoutPack(projectPath, "packs/house")).resolves.toMatchObject({ dir: "packs/house" });
  });
});
