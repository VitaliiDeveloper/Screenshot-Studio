// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { constants } from "node:fs";
import { link, lstat, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  execFileAsync,
  utf8,
  publishWithDependencies,
  canonicalDestination,
} from "./test-support.js";
import type { VerificationHandle } from "./test-support.js";

afterEach(removeTempRoots);

describe("publishFileSafely", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("uses BigIntStats for exact publication identity and link-count checks", async () => {
    const root = await makeTempRoot("safe-file-published-bigint-identity-");
    const statOptions: unknown[] = [];

    await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "bigint-identity",
      openStage: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: handle.writeFile.bind(handle),
          sync: handle.sync.bind(handle),
          close: handle.close.bind(handle),
          stat: (async (options?: { bigint?: boolean }) => {
            statOptions.push(options);
            return options?.bigint
              ? handle.stat({ bigint: true })
              : handle.stat();
          }) as typeof handle.stat,
        };
      },
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: (async (options?: { bigint?: boolean }) => {
            statOptions.push(options);
            return options?.bigint
              ? handle.stat({ bigint: true })
              : handle.stat();
          }) as typeof handle.stat,
          read: handle.read.bind(handle),
          readFile: handle.readFile.bind(handle),
          close: handle.close.bind(handle),
        };
      },
    });

    expect(statOptions.length).toBeGreaterThanOrEqual(3);
    expect(statOptions.every(
      (options) => (options as { bigint?: boolean } | undefined)?.bigint === true,
    )).toBe(true);
  });

  it("rejects a non-regular verification fd before reading from it", async () => {
    const root = await makeTempRoot("safe-file-verification-device-");
    const destination = await canonicalDestination(root, "resource.txt");
    const directoryStats = await lstat(root, { bigint: true });
    let readCalled = false;
    await writeFile(destination, "same bytes");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("same bytes"),
    }, {
      openVerification: async () => ({
        stat: (async () => directoryStats) as VerificationHandle["stat"],
        read: (async () => {
          readCalled = true;
          throw new Error("must not read non-regular verification fd");
        }) as VerificationHandle["read"],
        readFile: (async () => {
          readCalled = true;
          return Buffer.from("device bytes");
        }) as VerificationHandle["readFile"],
        close: async () => {},
      }),
    })).rejects.toThrow(/destination.*changed/i);

    expect(readCalled).toBe(false);
  });

  it("binds the destination name while its verification fd is open", async () => {
    const root = await makeTempRoot("safe-file-verification-open-binding-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldDestination = join(root, "held-destination");
    let swapped = false;
    await writeFile(destination, "same bytes");

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("same bytes"),
    }, {
      openVerification: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          read: (async (buffer, offset, length, position) => {
            const result = await handle.read(buffer, offset, length, position);
            if (!swapped) {
              await rename(destination, heldDestination);
              await writeFile(destination, "competitor", { flag: "wx" });
              swapped = true;
            }
            return result;
          }) as VerificationHandle["read"],
          readFile: (async () => {
            const bytes = await handle.readFile();
            if (!swapped) {
              await rename(destination, heldDestination);
              await writeFile(destination, "competitor", { flag: "wx" });
              swapped = true;
            }
            return bytes;
          }) as VerificationHandle["readFile"],
          close: async () => {
            await handle.close();
            throw new Error("verification close failed");
          },
        };
      },
    }).catch((caught: unknown) => caught);

    expect(swapped).toBe(true);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toHaveLength(2);
    expect((error as Error).message).toMatch(/destination.*changed.*close failed/i);
    expect(await readFile(destination, "utf8")).toBe("competitor");
    expect(await readFile(heldDestination, "utf8")).toBe("same bytes");
  });

  it.skipIf(process.platform === "win32")("rejects a FIFO stage swap without blocking", async () => {
    const root = await makeTempRoot("safe-file-published-fifo-stage-");
    const destination = join(root, "resource.txt");
    let verificationFlags: number | undefined;
    let swapped = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "fifo-stage",
      openVerification: async (path, flags) => {
        if (!swapped && path.endsWith(".resource.txt.fifo-stage.tmp")) {
          verificationFlags = flags;
          await rename(path, `${path}.regular`);
          await execFileAsync("mkfifo", [path]);
          swapped = true;
        }
        return open(path, flags);
      },
    })).rejects.toThrow(/stage.*changed|regular file/i);

    expect(swapped).toBe(true);
    expect(verificationFlags! & constants.O_NONBLOCK).not.toBe(0);
    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects an unexpected hard-link alias added during publication", async () => {
    const root = await makeTempRoot("safe-file-published-hard-link-alias-");
    const destination = join(root, "resource.txt");
    const alias = join(root, "attacker-alias");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-hard-link-alias",
      linkFile: async (source, target) => {
        await link(source, target);
        await link(source, alias);
      },
    })).rejects.toThrow(/stage.*changed|destination.*changed/i);

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(alias, "utf8")).toBe("published bytes");
  });

  it("verifies the committed destination when publication already removed its stage", async () => {
    const root = await makeTempRoot("safe-file-published-stage-removed-");
    const destination = join(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-stage-removed",
      linkFile: async (source, target) => {
        await link(source, target);
        await unlink(source);
      },
    })).resolves.toEqual({
      path: await canonicalDestination(root, "resource.txt"),
      created: true,
    });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
  });

  it("rejects a corrupted destination when publication already removed its stage", async () => {
    const root = await makeTempRoot("safe-file-published-stage-removed-corrupt-");
    const destination = join(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-stage-removed-corrupt",
      linkFile: async (source, target) => {
        await link(source, target);
        await unlink(source);
        await writeFile(target, "corrupted bytes");
      },
    })).rejects.toThrow(/destination.*changed/i);

    expect(await readFile(destination, "utf8")).toBe("corrupted bytes");
  });

  it("preserves a concurrent destination replacement when integrity rollback cannot prove ownership", async () => {
    const root = await makeTempRoot("safe-file-published-competitor-");
    const destination = join(root, "resource.txt");
    const heldPublication = join(root, "held-publication");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-competitor",
      linkFile: async (source, target) => {
        await link(source, target);
        await unlink(source);
        await rename(target, heldPublication);
        await writeFile(target, "competitor", { flag: "wx" });
      },
    })).rejects.toThrow(/destination.*changed.*rollback failed/i);

    expect(await readFile(destination, "utf8")).toBe("competitor");
    expect(await readFile(heldPublication, "utf8")).toBe("published bytes");
  });

  it("preserves a falsy primary when the failed publication stage disappeared", async () => {
    const root = await makeTempRoot("safe-file-falsy-stage-disappeared-");
    let rejected = false;

    try {
      await publishWithDependencies({
        root,
        relativePath: "resource.txt",
        bytes: utf8("bytes"),
      }, {
        randomId: () => "falsy-stage-disappeared",
        beforePublication: async ({ stagePath }) => {
          await unlink(stagePath);
          throw undefined;
        },
      });
    } catch (error) {
      rejected = true;
      expect(error).toBeUndefined();
    }

    expect(rejected).toBe(true);
  });

  it("uses an exclusive no-follow open for a random sibling stage", async () => {
    const root = await makeTempRoot("safe-file-stage-flags-");
    const flags: number[] = [];
    const opened: string[] = [];

    await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("bytes"),
    }, {
      randomId: () => "exclusive",
      openStage: async (path, value, mode) => {
        opened.push(path);
        flags.push(value);
        return open(path, value, mode);
      },
    });

    expect(opened).toEqual([await canonicalDestination(root, ".resource.txt.exclusive.tmp")]);
    expect(flags[0]! & constants.O_EXCL).not.toBe(0);
    if (typeof constants.O_NOFOLLOW === "number") {
      expect(flags[0]! & constants.O_NOFOLLOW).not.toBe(0);
    }
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("never removes a pre-existing stage when exclusive creation loses a collision", async () => {
    const root = await makeTempRoot("safe-file-stage-owned-");
    const stage = join(root, ".resource.txt.collision.tmp");
    await writeFile(stage, "unowned sentinel", { flag: "wx" });

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("bytes"),
    }, {
      randomId: () => "collision",
    })).rejects.toMatchObject({ code: "EEXIST" });

    expect(await readFile(stage, "utf8")).toBe("unowned sentinel");
    await expect(lstat(join(root, "resource.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});
