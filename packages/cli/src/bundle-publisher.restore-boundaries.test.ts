// SPDX-License-Identifier: Apache-2.0
import { link, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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
  it("never overwrites an occupant inserted at the no-replace publication boundary", async () => {
    const outDir = await makeTempRoot("bundle-output-publication-no-replace-");
    const destination = join(outDir, entries[0]!.relativePath);
    const competitor = Buffer.from("publication competitor");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let inserted = false;

    const insertCompetitor = async (): Promise<void> => {
      if (inserted) return;
      await writeFile(destination, competitor, { flag: "wx" });
      inserted = true;
    };

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: async (source, target) => {
          if (String(target) === destination) await insertCompetitor();
          await rename(source, target);
        },
        linkFile: async (source: string, target: string) => {
          if (target === destination) await insertCompetitor();
          await link(source, target);
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(await readFile(destination)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("prior");
  });

  it("never overwrites an occupant inserted at the no-replace restore boundary", async () => {
    const outDir = await makeTempRoot("bundle-output-restore-no-replace-");
    const destination = join(outDir, entries[0]!.relativePath);
    const competitor = Buffer.from("restore competitor");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let moves = 0;
    let links = 0;

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        move: async (source, target) => {
          moves += 1;
          if (moves === 2) throw new Error("publication interrupted");
          if (moves === 3) await writeFile(destination, competitor, { flag: "wx" });
          await rename(source, target);
        },
        linkFile: async (source: string, target: string) => {
          links += 1;
          if (links === 1) throw new Error("publication interrupted");
          if (links === 2) await writeFile(destination, competitor, { flag: "wx" });
          await link(source, target);
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(await readFile(destination)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8")).toBe("prior");
  });

  it("retains the backup when the restored output changes during final validation", async () => {
    const outDir = await makeTempRoot("bundle-output-restore-backup-boundary-");
    const destination = join(outDir, entries[0]!.relativePath);
    const competitor = Buffer.from("restored output competitor");
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, "prior");
    let restorationLinked = false;
    let restoredOutputVerifications = 0;
    let swapped = false;

    await expect(writeBundleOutputs({
      outDir,
      entries: [{ entry: entries[0]!, png: pngBytes() }],
      dependencies: {
        linkFile: async (source, target) => {
          if (String(target).endsWith("app-store-screenshots-bundle.zip")) {
            throw new Error("later publication failed");
          }
          await link(source, target);
          if (String(source).includes(`${join("backup", "0")}`) && target === destination) {
            restorationLinked = true;
          }
        },
        openVerification: async (path, flags) => {
          const handle = await open(path, flags);
          const verification = restorationLinked && path === destination
            ? ++restoredOutputVerifications
            : 0;
          return {
            stat: handle.stat.bind(handle),
            readFile: handle.readFile.bind(handle),
            close: async () => {
              await handle.close();
              if (verification === 2 && !swapped) {
                await rm(destination, { force: true });
                await writeFile(destination, competitor, { flag: "wx" });
                swapped = true;
              }
            },
          };
        },
      },
    })).rejects.toThrow(/rollback failed; recovery data retained/i);

    expect(swapped).toBe(true);
    expect(await readFile(destination)).toEqual(competitor);
    const recoveryDirectories = await stagingDirectories(outDir);
    expect(recoveryDirectories).toHaveLength(1);
    expect(await readFile(join(outDir, recoveryDirectories[0]!, "backup", "0"), "utf8"))
      .toBe("prior");
  });

  it("restores pre-existing output aliases that share one hard-linked inode", async () => {
    const outDir = await makeTempRoot("bundle-output-restore-hard-link-aliases-");
    const first = join(outDir, entries[0]!.relativePath);
    const second = join(outDir, entries[1]!.relativePath);
    await mkdir(dirname(first), { recursive: true });
    await mkdir(dirname(second), { recursive: true });
    await writeFile(first, "shared prior");
    await link(first, second);

    await expect(writeBundleOutputs({
      outDir,
      entries: [
        { entry: entries[0]!, png: pngBytes() },
        { entry: entries[1]!, png: pngBytes() },
      ],
      dependencies: {
        linkFile: async (source, target) => {
          if (String(target).endsWith("app-store-screenshots-bundle.zip")) {
            throw new Error("zip publication failed");
          }
          await link(source, target);
        },
      },
    })).rejects.toThrow(/zip publication failed/);

    expect(await readFile(first, "utf8")).toBe("shared prior");
    expect(await readFile(second, "utf8")).toBe("shared prior");
    const firstStats = await stat(first, { bigint: true });
    const secondStats = await stat(second, { bigint: true });
    expect(firstStats.ino).toBe(secondStats.ino);
    expect(firstStats.nlink).toBe(2n);
    expect(await stagingDirectories(outDir)).toEqual([]);
  });
});
