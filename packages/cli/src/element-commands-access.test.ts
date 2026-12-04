// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ basename: "", code: "" }));

// Only the probe of the media file fails; the project document resolves for real.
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

const { assertProjectMediaFile } = await import("./element-commands.js");

const roots: string[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function projectFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "element-access-"));
  roots.push(root);
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, "{}\n");
  return projectPath;
}

describe("assertProjectMediaFile canonical path probe", () => {
  it.each(["EACCES", "ELOOP"])("propagates %s instead of reporting the file as missing", async (code) => {
    const projectPath = await projectFile();
    failure.basename = "shot.png";
    failure.code = code;

    const rejection = expect(assertProjectMediaFile(projectPath, "assets/shot.png")).rejects;
    await rejection.toMatchObject({ code });
    await rejection.not.toThrow(/Media file not found/);
  });

  it.each(["ENOENT", "ENOTDIR"])("reports %s as a missing media file", async (code) => {
    const projectPath = await projectFile();
    failure.basename = "shot.png";
    failure.code = code;

    await expect(assertProjectMediaFile(projectPath, "assets/shot.png"))
      .rejects.toThrow("Media file not found in project: assets/shot.png");
  });
});
