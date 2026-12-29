// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, open, readFile, readdir, rename, unlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { publishFileSafely, SafeFileConflictError } from "../safe-file-publisher.js";
import {
  utf8,
  publishWithDependencies,
  stageEntries,
  canonicalDestination,
} from "./test-support.js";
import type { VerificationHandle } from "./test-support.js";

afterEach(removeTempRoots);

describe("publishFileSafely", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("returns created false for exact create-only reuse", async () => {
    const root = await makeTempRoot("safe-file-create-reuse-");
    const destination = join(root, "resource.txt");
    await writeFile(destination, "same bytes");

    await expect(publishFileSafely({
      root,
      relativePath: "resource.txt",
      bytes: utf8("same bytes"),
    })).resolves.toEqual({ path: await canonicalDestination(root, "resource.txt"), created: false });

    expect(await readFile(destination, "utf8")).toBe("same bytes");
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("does not reuse bytes from an opened inode after the destination name is replaced", async () => {
    const root = await makeTempRoot("safe-file-create-reuse-rebind-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldDestination = join(root, "held-destination");
    let swapped = false;
    let readCalled = false;
    await writeFile(destination, "same bytes");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("same bytes"),
    }, {
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        if (!swapped && path === destination) {
          await rename(destination, heldDestination);
          await writeFile(destination, "competitor", { flag: "wx" });
          swapped = true;
        }
        return {
          stat: handle.stat.bind(handle),
          read: (async (buffer, offset, length, position) => {
            readCalled = true;
            return handle.read(buffer, offset, length, position);
          }) as VerificationHandle["read"],
          readFile: (async () => {
            readCalled = true;
            return handle.readFile();
          }) as VerificationHandle["readFile"],
          close: handle.close.bind(handle),
        };
      },
    })).rejects.toThrow(/destination.*changed/i);

    expect(swapped).toBe(true);
    expect(readCalled).toBe(false);
    expect(await readFile(destination, "utf8")).toBe("competitor");
    expect(await readFile(heldDestination, "utf8")).toBe("same bytes");
  });

  it("rejects different bytes under create-only semantics", async () => {
    const root = await makeTempRoot("safe-file-create-conflict-");
    const destination = join(root, "resource.txt");
    await writeFile(destination, "old bytes");

    const error = await publishFileSafely({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      name: "SafeFileConflictError",
      code: "SAFE_FILE_CONFLICT",
      path: await canonicalDestination(root, "resource.txt"),
    });
    expect(error).toBeInstanceOf(SafeFileConflictError);
    expect((error as Error).message).toMatch(/different bytes/);
    expect(await readFile(destination, "utf8")).toBe("old bytes");
  });

  it("tolerates a link-count-only transition while comparing create-only bytes", async () => {
    const root = await makeTempRoot("safe-file-create-conflict-link-transition-");
    const destination = await canonicalDestination(root, "resource.txt");
    const cleanupAlias = join(root, "cleanup-alias");
    let transitioned = false;
    await writeFile(destination, "old bytes");
    await link(destination, cleanupAlias);

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
    }, {
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: (async (options?: { bigint?: boolean }) => {
            const stats = options?.bigint
              ? await handle.stat({ bigint: true })
              : await handle.stat();
            if (!transitioned && path === destination) {
              await unlink(cleanupAlias);
              transitioned = true;
            }
            return stats;
          }) as typeof handle.stat,
          read: handle.read.bind(handle),
          readFile: handle.readFile.bind(handle),
          close: handle.close.bind(handle),
        };
      },
    }).catch((caught: unknown) => caught);

    expect(transitioned).toBe(true);
    expect(error).toBeInstanceOf(SafeFileConflictError);
    expect(await readFile(destination, "utf8")).toBe("old bytes");
  });

  it("rejects a same-inode rewrite hidden by a ctime-only transition", async () => {
    const root = await makeTempRoot("safe-file-create-rewrite-ctime-");
    const destination = await canonicalDestination(root, "resource.txt");
    const fixedTime = new Date("2020-01-01T00:00:00.000Z");
    let rewritten = false;
    await writeFile(destination, "same bytes");
    await utimes(destination, fixedTime, fixedTime);

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("same bytes"),
    }, {
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          read: (async (buffer, offset, length, position) => {
            if (!rewritten && path === destination) {
              await writeFile(destination, "other byte");
              await utimes(destination, fixedTime, fixedTime);
              rewritten = true;
            }
            return handle.read(buffer, offset, length, position);
          }) as VerificationHandle["read"],
          readFile: handle.readFile.bind(handle),
          close: handle.close.bind(handle),
        };
      },
    })).rejects.toBeInstanceOf(SafeFileConflictError);

    expect(rewritten).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("other byte");
    expect(await stageEntries(root)).toEqual([]);
  });

  it("allows only one concurrent create-only writer with different bytes", async () => {
    const root = await makeTempRoot("safe-file-concurrent-different-");
    const destination = join(root, "resource.txt");
    const first = utf8("first bytes");
    const second = utf8("second bytes");

    const results = await Promise.allSettled([
      publishFileSafely({ root, relativePath: "resource.txt", bytes: first }),
      publishFileSafely({ root, relativePath: "resource.txt", bytes: second }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((result) => result.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      reason: {
        name: "SafeFileConflictError",
        code: "SAFE_FILE_CONFLICT",
        path: await canonicalDestination(root, "resource.txt"),
      },
    });
    expect([Buffer.from(first), Buffer.from(second)]).toContainEqual(await readFile(destination));
    expect(await stageEntries(root)).toEqual([]);
  });

  it("lets concurrent create-only writers with identical bytes converge", async () => {
    const root = await makeTempRoot("safe-file-concurrent-identical-");
    const destination = join(root, "resource.txt");
    const bytes = utf8("same bytes");

    const results = await Promise.all([
      publishFileSafely({ root, relativePath: "resource.txt", bytes }),
      publishFileSafely({ root, relativePath: "resource.txt", bytes }),
    ]);

    expect(results.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await readFile(destination)).toEqual(Buffer.from(bytes));
    expect(await stageEntries(root)).toEqual([]);
  });

  it("converges when the winner quarantines its linked stage during the loser's comparison", async () => {
    const root = await makeTempRoot("safe-file-concurrent-identical-quarantine-");
    const destination = await canonicalDestination(root, "resource.txt");
    const bytes = utf8("same bytes");
    let markWinnerLinked!: () => void;
    let markLoserReading!: () => void;
    let markStageQuarantined!: () => void;
    const winnerLinked = new Promise<void>((resolve) => { markWinnerLinked = resolve; });
    const loserReading = new Promise<void>((resolve) => { markLoserReading = resolve; });
    const stageQuarantined = new Promise<void>((resolve) => { markStageQuarantined = resolve; });
    let loserComparisonReads = 0;

    const winner = publishWithDependencies({ root, relativePath: "resource.txt", bytes }, {
      randomId: () => "winner",
      linkFile: async (source, target) => {
        await link(source, target);
        markWinnerLinked();
      },
      // The cleanup rename changes the shared inode's ctime while its link count stays at 2.
      quarantineFile: async (source, target) => {
        await loserReading;
        // Let the filesystem clock (about 15 ms on Windows) pass the link's ctime first.
        await delay(50);
        await rename(source, target);
        markStageQuarantined();
      },
    });
    const loser = publishWithDependencies({ root, relativePath: "resource.txt", bytes }, {
      randomId: () => "loser",
      beforePublication: () => winnerLinked,
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          // Only the bounded destination comparison uses positional reads.
          read: (async (buffer, offset, length, position) => {
            if (path === destination && loserComparisonReads++ === 0) {
              markLoserReading();
              await stageQuarantined;
            }
            return handle.read(buffer, offset, length, position);
          }) as VerificationHandle["read"],
          readFile: handle.readFile.bind(handle),
          close: handle.close.bind(handle),
        };
      },
    });

    await expect(Promise.all([winner, loser])).resolves.toEqual([
      { path: destination, created: true },
      { path: destination, created: false },
    ]);
    expect(loserComparisonReads).toBeGreaterThanOrEqual(2);
    expect(await readFile(destination)).toEqual(Buffer.from(bytes));
    // Also proves no stage quarantine (`<stage>.tmp.<uuid>.quarantine`) was left behind.
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });
});
