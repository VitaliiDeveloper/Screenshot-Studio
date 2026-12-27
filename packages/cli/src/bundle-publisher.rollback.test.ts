// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, mkdir, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { writeBundleOutputs } from "./bundle-publisher.js";
import {
  entries,
  pngBytes,
  stagingDirectories,
} from "./bundle-publisher-test-support.js";

afterEach(removeTempRoots);

describe("writeBundleOutputs", () => {
  it("rolls back earlier output when a later ancestor is swapped after initial preflight", async () => {
    const outDir = await makeTempRoot("bundle-output-later-ancestor-swap-");
    const outside = await makeTempRoot("bundle-output-later-ancestor-outside-");
    const first = join(outDir, entries[0]!.relativePath);
    const laterAncestor = join(outDir, "android", "phone");
    const heldAncestor = join(outDir, "held-phone");
    await mkdir(dirname(first), { recursive: true });
    await mkdir(laterAncestor, { recursive: true });
    await writeFile(first, "prior");
    await writeFile(join(outside, "sentinel.txt"), "outside");
    let publications = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        move: rename,
        linkFile: async (source, target) => {
          await link(source, target);
          publications += 1;
          if (publications === 1) {
            await rename(laterAncestor, heldAncestor);
            await symlink(outside, laterAncestor);
          }
        },
      },
    })).rejects.toThrow(/symbolic link/);

    expect(await readFile(first, "utf8")).toBe("prior");
    expect(await readFile(join(outside, "sentinel.txt"), "utf8")).toBe("outside");
    await expect(stat(join(outside, "uk", "02-two-two.png"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rolls back replaced and new generated files when publication fails", async () => {
    const outDir = await makeTempRoot("bundle-output-publish-fail-");
    const first = join(outDir, entries[0]!.relativePath);
    const second = join(outDir, entries[1]!.relativePath);
    const sentinel = join(outDir, "keep.txt");
    await mkdir(dirname(first), { recursive: true });
    await writeFile(first, "prior");
    await writeFile(sentinel, "unrelated");
    let publications = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        move: rename,
        linkFile: vi.fn(async (source, destination) => {
          publications += 1;
          if (publications === 2) throw new Error("publish interrupted");
          await link(source, destination);
        }),
      },
    })).rejects.toThrow(/publish interrupted/);

    expect(await readFile(first, "utf8")).toBe("prior");
    await expect(stat(second)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(sentinel, "utf8")).toBe("unrelated");
    expect(await stagingDirectories(outDir)).toEqual([]);
  });

  it("preserves a falsy publication failure after successful rollback", async () => {
    const outDir = await makeTempRoot("bundle-output-falsy-publish-fail-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let publications = 0;
    let rejected = false;

    try {
      await writeBundleOutputs({
        outDir,
        entries: [{ entry: entries[0]!, png: pngBytes() }],
        dependencies: {
          move: rename,
          linkFile: async (source, target) => {
            publications += 1;
            if (publications === 1) throw undefined;
            await link(source, target);
          },
        },
      });
    } catch (error) {
      rejected = true;
      expect(error).toBeUndefined();
    }

    expect(rejected).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("prior");
    expect(await stagingDirectories(outDir)).toEqual([]);
  });

  it("aggregates cleanup failure behind a falsy publication primary", async () => {
    const outDir = await makeTempRoot("bundle-output-falsy-cleanup-fail-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let publications = 0;

    const error = await writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: rename,
        linkFile: async (source, target) => {
          publications += 1;
          if (publications === 1) throw undefined;
          await link(source, target);
        },
        remove: async () => { throw new Error("staging cleanup failed"); },
      },
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors[0]).toBeUndefined();
    expect((error as AggregateError).errors[1]).toMatchObject({ message: "staging cleanup failed" });
    expect(await readFile(destination, "utf8")).toBe("prior");
  });

  it("retains recovery data and reports both errors when rollback fails", async () => {
    const outDir = await makeTempRoot("bundle-output-rollback-fail-");
    const first = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(first), { recursive: true });
    await writeFile(first, "prior");
    let publications = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: rename,
        linkFile: vi.fn(async (source, destination) => {
          publications += 1;
          if (publications === 2) throw new Error("publish interrupted");
          if (publications === 3) throw new Error("restore failed");
          await link(source, destination);
        }),
      },
    })).rejects.toThrow(/publish interrupted; bundle output rollback failed; recovery data retained at/);

    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("prior");
  });

  it("keeps a backup changed in staging out of the output during rollback", async () => {
    const outDir = await makeTempRoot("bundle-output-tampered-backup-");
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
          if (moves === 1) await writeFile(target as string, "tampered");
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/);

    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("tampered");
  });

  it("restores the prior output when its backup move commits and then reports failure", async () => {
    const outDir = await makeTempRoot("bundle-output-ambiguous-backup-");
    const destination = join(outDir, entries[0]!.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: async (source, target) => {
          await rename(source, target);
          throw new Error("move reported failure after committing");
        },
      },
    })).rejects.toThrow(/move reported failure after committing/);

    expect(await readFile(destination, "utf8")).toBe("prior");
    expect(await stagingDirectories(outDir)).toEqual([]);
  });
});
