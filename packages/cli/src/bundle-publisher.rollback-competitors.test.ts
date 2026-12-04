// SPDX-License-Identifier: Apache-2.0
import { link, lstat, mkdir, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeBundleOutputs } from "./bundle-publisher.js";
import {
  entries,
  pngBytes,
  stagingDirectories,
} from "./bundle-publisher-test-support.js";
import { DURABLE_SCENARIO_TIMEOUT_MS } from "./durable-scenario-test-support.js";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

afterEach(removeTempRoots);

describe("writeBundleOutputs", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("rejects a leaf swapped after backup and retains recovery instead of deleting it", async () => {
    const outDir = await makeTempRoot("bundle-output-leaf-swap-");
    const outsideRoot = await makeTempRoot("bundle-output-leaf-swap-outside-");
    const destination = join(outDir, entries[0]!.relativePath);
    const outside = join(outsideRoot, "sentinel.png");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    await writeFile(outside, "outside");
    let moves = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: async (source, target) => {
          moves += 1;
          await rename(source, target);
          if (moves === 1) await symlink(outside, destination);
        },
      },
    })).rejects.toThrow(/bundle output rollback failed; recovery data retained/);

    expect((await lstat(destination)).isSymbolicLink()).toBe(true);
    expect(await readFile(outside, "utf8")).toBe("outside");
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("prior");
  });

  it("does not overwrite a concurrent regular leaf while restoring backup", async () => {
    const outDir = await makeTempRoot("bundle-output-rollback-concurrent-leaf-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let moves = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: async (source, target) => {
          moves += 1;
          await rename(source, target);
          if (moves === 1) await writeFile(destination, "competitor", { flag: "wx" });
        },
      },
    })).rejects.toThrow(/bundle output rollback failed; recovery data retained/);

    expect(await readFile(destination, "utf8")).toBe("competitor");
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("prior");
  });

  it("preserves a different regular inode that replaces an already-published output", async () => {
    const outDir = await makeTempRoot("bundle-output-rollback-replaced-published-");
    const first = join(outDir, entries[0]!.relativePath);
    const second = join(outDir, entries[1]!.relativePath);
    const displacedPublished = join(outDir, "displaced-published.png");
    const competitor = Buffer.from("concurrent regular replacement");
    let replaced = false;

    const replacePublishedThenFail = async (): Promise<never> => {
      if (!replaced) {
        await rename(first, displacedPublished);
        await writeFile(first, competitor, { flag: "wx" });
        replaced = true;
      }
      throw new Error("later publication failed");
    };

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        move: async (source, target) => {
          if (String(target) === second) return replacePublishedThenFail();
          await rename(source, target);
        },
        linkFile: async (source: string, target: string) => {
          if (target === second) return replacePublishedThenFail();
          await link(source, target);
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(await readFile(first)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
  });

  it("preserves in-place concurrent bytes written to an already-published output", async () => {
    const outDir = await makeTempRoot("bundle-output-rollback-mutated-published-");
    const first = join(outDir, entries[0]!.relativePath);
    const second = join(outDir, entries[1]!.relativePath);
    const competitor = Buffer.from("concurrent in-place replacement");
    let originalIdentity: { dev: bigint; ino: bigint } | undefined;

    const mutatePublishedThenFail = async (): Promise<never> => {
      const before = await stat(first, { bigint: true });
      originalIdentity = { dev: before.dev, ino: before.ino };
      await writeFile(first, competitor);
      const after = await stat(first, { bigint: true });
      expect({ dev: after.dev, ino: after.ino }).toEqual(originalIdentity);
      throw new Error("later publication failed");
    };

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        move: async (source, target) => {
          if (String(target) === second) return mutatePublishedThenFail();
          await rename(source, target);
        },
        linkFile: async (source: string, target: string) => {
          if (target === second) return mutatePublishedThenFail();
          await link(source, target);
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(originalIdentity).toBeDefined();
    expect(await readFile(first)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
  });

  it("quarantines rather than deleting a replacement installed at rollback removal", async () => {
    const outDir = await makeTempRoot("bundle-output-rollback-remove-race-");
    const first = join(outDir, entries[0]!.relativePath);
    const second = join(outDir, entries[1]!.relativePath);
    const displacedPublished = join(outDir, "displaced-published.png");
    const competitor = Buffer.from("rollback removal competitor");
    let swapped = false;

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        move: async (source, target) => {
          if (
            !swapped
            && String(source) === first
            && String(target).includes(`${join("quarantine", "0")}`)
          ) {
            await rename(first, displacedPublished);
            await writeFile(first, competitor, { flag: "wx" });
            swapped = true;
          }
          await rename(source, target);
        },
        linkFile: async (source, target) => {
          if (target === second) throw new Error("later publication failed");
          await link(source, target);
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(swapped).toBe(true);
    expect(await readFile(first)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "quarantine", "0")))
      .toEqual(competitor);
  });
});
