// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, realpath as realRealpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ basename: "", code: "" }));

// Only the probe of the named folder fails; its parents resolve for real.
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

const { realPathOf } = await import("./store-key-files.js");

const roots: string[] = [];

afterEach(async () => {
  failure.basename = "";
  failure.code = "";
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function root(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "store-key-files-access-"));
  roots.push(directory);
  return directory;
}

describe("realPathOf", () => {
  it.each(["EACCES", "ELOOP"])("propagates %s instead of comparing a lexical guess", async (code) => {
    const parent = await root();
    failure.basename = "store-credentials";
    failure.code = code;

    await expect(realPathOf(join(parent, "store-credentials"))).rejects.toMatchObject({ code });
  });

  it("resolves a not-yet-created folder through its real parent", async () => {
    const parent = await root();

    await expect(realPathOf(join(parent, "store-credentials", "nested")))
      .resolves.toBe(join(await realRealpath(parent), "store-credentials", "nested"));
  });
});
