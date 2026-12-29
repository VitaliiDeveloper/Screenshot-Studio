// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  utf8,
  publishWithDependencies,
  canonicalDestination,
} from "./test-support.js";

afterEach(removeTempRoots);

describe("publishFileSafely", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("rejects a destination replacement made by a failing post-commit cleanup", async () => {
    const root = await makeTempRoot("safe-file-published-cleanup-rebind-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldPublication = join(root, "held-publication");
    let swapped = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "cleanup-rebind",
      removeStage: async () => {
        if (!swapped) {
          await rename(destination, heldPublication);
          await writeFile(destination, "competitor", { flag: "wx" });
          swapped = true;
        }
        throw new Error("stage cleanup failed");
      },
    })).rejects.toThrow(/destination.*changed/i);

    expect(swapped).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("competitor");
    expect(await readFile(heldPublication, "utf8")).toBe("published bytes");
  });

  it("rejects a post-commit stage integrity failure instead of treating it as cleanup-only", async () => {
    const root = await makeTempRoot("safe-file-published-integrity-failure-");
    const destination = join(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-integrity-failure",
      linkFile: async (source, target) => {
        await link(source, target);
        await writeFile(source, "corrupted bytes");
      },
    })).rejects.toThrow(/stage.*changed|destination.*changed/i);

    expect(await readFile(destination, "utf8")).toBe("corrupted bytes");
  });

  it("rejects a committed destination name moved to an alias while preserving its competitor", async () => {
    const root = await makeTempRoot("safe-file-published-destination-binding-");
    const destination = join(root, "resource.txt");
    const heldPublication = join(root, "held-publication");
    let initialPublication = true;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "destination-binding",
      linkFile: async (source, target) => {
        await link(source, target);
        if (initialPublication) {
          initialPublication = false;
          await rename(target, heldPublication);
          await writeFile(target, "competitor", { flag: "wx" });
        }
      },
    })).rejects.toThrow(/destination.*changed/i);

    expect(await readFile(destination, "utf8")).toBe("competitor");
    expect(await readFile(heldPublication, "utf8")).toBe("published bytes");
  });

  it("quarantines a rollback replacement and never overwrites an occupant at restore", async () => {
    const root = await makeTempRoot("safe-file-published-rollback-quarantine-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldPublication = join(root, "held-publication");
    const alias = join(root, "publication-alias");
    let quarantinePath = "";
    let rollbackSwapped = false;
    let restoreOccupied = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "rollback-quarantine",
      linkFile: async (source, target) => {
        await link(source, target);
        if (!quarantinePath && target === destination) await link(source, alias);
      },
      quarantineFile: async (source, target) => {
        if (!rollbackSwapped && source === destination) {
          await rename(destination, heldPublication);
          await writeFile(destination, "rollback competitor", { flag: "wx" });
          quarantinePath = target;
          rollbackSwapped = true;
        }
        await rename(source, target);
      },
      restoreLink: async (source, target) => {
        if (source === quarantinePath && target === destination) {
          await writeFile(destination, "restore-boundary competitor", { flag: "wx" });
          restoreOccupied = true;
        }
        await link(source, target);
      },
    })).rejects.toThrow(/rollback failed|recovery/i);

    expect(rollbackSwapped).toBe(true);
    expect(restoreOccupied).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("restore-boundary competitor");
    expect(await readFile(quarantinePath, "utf8")).toBe("rollback competitor");
    expect(await readFile(heldPublication, "utf8")).toBe("published bytes");
  });

  it("cleans both exact committed links after a transient destination verification failure", async () => {
    const root = await makeTempRoot("safe-file-published-exact-rollback-");
    const destination = await canonicalDestination(root, "resource.txt");
    let failedDestinationVerification = false;

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "exact-rollback",
      openVerification: async (path, flags) => {
        if (!failedDestinationVerification && path === destination) {
          failedDestinationVerification = true;
          throw new Error("transient destination verification failure");
        }
        return open(path, flags);
      },
    }).catch((caught: unknown) => caught);

    expect(failedDestinationVerification).toBe(true);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AggregateError);
    expect((error as Error).message).toMatch(/destination.*changed/i);
    expect(await readdir(root)).toEqual([]);
  });

  it("rolls back cleanly when only the post-stage-removal destination verification fails", async () => {
    const root = await makeTempRoot("safe-file-published-second-verification-");
    const destination = await canonicalDestination(root, "resource.txt");
    let destinationVerifications = 0;

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "second-verification",
      openVerification: async (path, flags) => {
        if (path === destination) {
          destinationVerifications += 1;
          if (destinationVerifications === 2) {
            throw new Error("second destination verification failed");
          }
        }
        return open(path, flags);
      },
    }).catch((caught: unknown) => caught);

    expect(destinationVerifications).toBeGreaterThanOrEqual(2);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AggregateError);
    expect((error as Error).message).toMatch(/destination.*changed/i);
    expect(await readdir(root)).toEqual([]);
  });

  it("reconciles an exact rollback unlink that commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-published-ambiguous-unlink-");
    const destination = await canonicalDestination(root, "resource.txt");
    let failedDestinationVerification = false;
    let destinationQuarantinePath = "";

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "ambiguous-unlink",
      openVerification: async (path, flags) => {
        if (!failedDestinationVerification && path === destination) {
          failedDestinationVerification = true;
          throw new Error("transient destination verification failure");
        }
        return open(path, flags);
      },
      quarantineFile: async (source, target) => {
        if (source === destination) destinationQuarantinePath = target;
        await rename(source, target);
      },
      removeStage: async (path) => {
        await unlink(path);
        if (path === destinationQuarantinePath) {
          throw new Error("destination rollback unlink completion unknown");
        }
      },
    }).catch((caught: unknown) => caught);

    expect(failedDestinationVerification).toBe(true);
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as Error).message).toMatch(/unlink completion unknown/i);
    expect((error as Error).message).not.toMatch(/recovery retained/i);
    expect(await readdir(root)).toEqual([]);
  });

  it("does not treat a falsy committed-destination verification failure as success", async () => {
    const root = await makeTempRoot("safe-file-published-falsy-verification-");
    const destination = await canonicalDestination(root, "resource.txt");
    let failedDestinationVerification = false;
    let rejected = false;

    try {
      await publishWithDependencies({
        root,
        relativePath: "resource.txt",
        bytes: utf8("published bytes"),
      }, {
        randomId: () => "falsy-verification",
        openVerification: async (path, flags) => {
          const handle = await open(path, flags);
          return {
            stat: (async (options?: { bigint?: boolean }) => {
              if (!failedDestinationVerification && path === destination) {
                failedDestinationVerification = true;
                throw null;
              }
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
    } catch (error) {
      rejected = true;
      expect(error).toBeNull();
    }

    expect(failedDestinationVerification).toBe(true);
    expect(rejected).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });
});
