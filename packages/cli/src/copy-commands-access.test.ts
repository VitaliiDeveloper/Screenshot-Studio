// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ basename: "", code: "" }));

// Only the probe of the exchange-file target fails; every other path resolves for real.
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

const { assertExchangeTarget } = await import("./copy-commands.js");

const roots: string[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function projectFile(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "copy-access-"));
  roots.push(root);
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, "{}\n");
  return projectPath;
}

describe("assertExchangeTarget canonical path probe", () => {
  it.each(["EACCES", "ELOOP"])("propagates %s instead of guessing the target from its parent", async (code) => {
    const projectPath = await projectFile();
    failure.basename = "copy.csv";
    failure.code = code;

    await expect(assertExchangeTarget(projectPath, join(projectPath, "..", "copy.csv"), false))
      .rejects.toMatchObject({ code });
  });

  it("resolves a not-yet-created target through its parent", async () => {
    const projectPath = await projectFile();
    failure.basename = "copy.csv";
    failure.code = "ENOENT";

    await expect(assertExchangeTarget(projectPath, join(projectPath, "..", "copy.csv"), false)).resolves.toBeUndefined();
  });
});
