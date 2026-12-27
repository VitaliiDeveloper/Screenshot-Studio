// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, mkdir, open, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { contentRevision } from "./fs-basics.js";
import { removeOwnedStage } from "./stage-removal.js";
import type { CapturedError, PublicationDependencies, StageIdentity } from "./types.js";
import { utf8 } from "./test-support.js";

afterEach(removeTempRoots);

const BYTES = utf8("published bytes");

type Dependencies = Required<Pick<
  PublicationDependencies,
  "removeStage" | "quarantineFile" | "restoreLink" | "openVerification"
>>;

interface Scenario {
  root: string;
  stagePath: string;
  destinationPath: string;
  identity: StageIdentity;
}

/** A synced stage holding `BYTES`; a committed scenario also hard-links it to the destination. */
async function scenario(prefix: string, committed: boolean): Promise<Scenario> {
  const root = await makeTempRoot(`stage-removal-${prefix}-`);
  const stagePath = join(root, ".resource.txt.stage.tmp");
  const destinationPath = join(root, "resource.txt");
  await writeFile(stagePath, BYTES, { flag: "wx" });
  if (committed) await link(stagePath, destinationPath);
  const stats = await lstat(stagePath, { bigint: true });
  return {
    root,
    stagePath,
    destinationPath,
    identity: { device: stats.dev, inode: stats.ino, revision: contentRevision(BYTES) },
  };
}

function defaults(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    removeStage: unlink,
    quarantineFile: rename,
    restoreLink: link,
    openVerification: (path, flags) => open(path, flags),
    ...overrides,
  };
}

function remove(
  context: Scenario,
  options: {
    committed: boolean;
    primary?: unknown;
    revalidate?: () => Promise<void>;
    dependencies?: Partial<Dependencies>;
  },
): Promise<void> {
  const dependencies = defaults(options.dependencies);
  const primaryError: CapturedError | null = options.primary === undefined ? null : { value: options.primary };
  return removeOwnedStage(
    context.stagePath,
    context.destinationPath,
    dependencies.removeStage,
    primaryError,
    options.committed,
    options.revalidate ?? (async () => undefined),
    context.identity,
    BYTES,
    dependencies.quarantineFile,
    dependencies.restoreLink,
    dependencies.openVerification,
  );
}

async function caught(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(() => undefined, (failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

async function quarantineEntries(root: string, purpose: string): Promise<string[]> {
  return (await readdir(root)).filter((name) => name.endsWith(`.${purpose}`)).map((name) => join(root, name));
}

/** Puts a foreign directory holding one file at `path`, as a competitor swapping the name would. */
async function replaceWithDirectory(path: string): Promise<{ path: string; inode: bigint }> {
  await mkdir(path);
  await writeFile(join(path, "foreign.txt"), "foreign bytes");
  return { path, inode: (await lstat(path, { bigint: true })).ino };
}

async function expectReplacementUntouched(replacement: { path: string; inode: bigint } | undefined): Promise<void> {
  expect(replacement).toBeDefined();
  const info = await lstat(replacement!.path, { bigint: true });
  expect(info.isDirectory()).toBe(true);
  expect(info.ino).toBe(replacement!.inode);
  expect(await readdir(replacement!.path)).toEqual(["foreign.txt"]);
  expect(await readFile(join(replacement!.path, "foreign.txt"), "utf8")).toBe("foreign bytes");
}

async function links(path: string): Promise<bigint> {
  return (await lstat(path, { bigint: true })).nlink;
}

describe("removeOwnedStage before the publication commits", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("removes an exactly owned stage and leaves nothing behind", async () => {
    const context = await scenario("uncommitted-owned", false);
    await expect(remove(context, { committed: false })).resolves.toBeUndefined();
    expect(await readdir(context.root)).toEqual([]);
  });

  it("rethrows the primary error after removing an owned stage", async () => {
    const context = await scenario("uncommitted-primary", false);
    const primary = new Error("write failed");
    await expect(remove(context, { committed: false, primary })).rejects.toBe(primary);
    expect(await readdir(context.root)).toEqual([]);
  });

  it("accepts an already absent stage and still reports the primary error", async () => {
    const context = await scenario("uncommitted-absent", false);
    await unlink(context.stagePath);
    await expect(remove(context, { committed: false })).resolves.toBeUndefined();

    const primary = new Error("link failed");
    await expect(remove(context, { committed: false, primary })).rejects.toBe(primary);
  });

  it("restores a stage whose bytes changed instead of deleting it", async () => {
    const context = await scenario("uncommitted-changed-bytes", false);
    await writeFile(context.stagePath, "competitor bytes");

    const error = await caught(remove(context, { committed: false }));

    expect(error).toBeInstanceOf(AggregateError);
    expect(error.message).toMatch(/^Publication stage cleanup failed; recovery retained at /);
    expect(await readFile(context.stagePath, "utf8")).toBe("competitor bytes");
    const [recovery] = await quarantineEntries(context.root, "quarantine");
    expect(error.message).toContain(recovery!);
    expect(await readFile(recovery!, "utf8")).toBe("competitor bytes");
  });

  it("restores a competitor that replaced the stage name and joins it to the primary error", async () => {
    const context = await scenario("uncommitted-competitor", false);
    await unlink(context.stagePath);
    await writeFile(context.stagePath, "competitor", { flag: "wx" });
    const primary = new Error("publication failed");

    const error = await caught(remove(context, { committed: false, primary }));

    expect(error).toBeInstanceOf(AggregateError);
    expect(error.cause).toBe(primary);
    expect(error.message).toMatch(/^publication failed; stage cleanup failed: Publication stage cleanup failed; recovery retained at /);
    expect(await readFile(context.stagePath, "utf8")).toBe("competitor");
  });

  it("does not remove a stage that gained another hard link", async () => {
    const context = await scenario("uncommitted-extra-link", false);
    const sibling = join(context.root, "other-name.txt");
    await link(context.stagePath, sibling);

    const error = await caught(remove(context, { committed: false }));

    expect(error.message).toMatch(/^Publication stage cleanup failed; /);
    expect(await readFile(sibling, "utf8")).toBe("published bytes");
    expect(await readFile(context.stagePath, "utf8")).toBe("published bytes");
  });

  it("leaves the stage in place when quarantine fails before moving it", async () => {
    const context = await scenario("uncommitted-quarantine-fails", false);
    const quarantineError = new Error("rename refused");
    const quarantineFile = async () => {
      throw quarantineError;
    };

    await expect(remove(context, { committed: false, dependencies: { quarantineFile } })).rejects.toBe(quarantineError);

    const primary = new Error("publication failed");
    const error = await caught(remove(context, { committed: false, primary, dependencies: { quarantineFile } }));
    expect(error).toBeInstanceOf(AggregateError);
    expect((error as AggregateError).errors).toEqual([primary, quarantineError]);
    expect(await readdir(context.root)).toEqual([".resource.txt.stage.tmp"]);
  });

  it("reports a quarantine that claims success without capturing the stage", async () => {
    const context = await scenario("uncommitted-quarantine-noop", false);
    await expect(remove(context, { committed: false, dependencies: { quarantineFile: async () => undefined } }))
      .rejects.toThrow(`Publication quarantine mutation had an unexpected outcome: ${context.stagePath}`);
    expect(await readFile(context.stagePath, "utf8")).toBe("published bytes");
  });

  it("never mutates when the ancestor revalidation fails", async () => {
    const context = await scenario("uncommitted-revalidate-fails", false);
    const revalidationError = new Error("ancestor changed");
    await expect(remove(context, {
      committed: false,
      revalidate: async () => {
        throw revalidationError;
      },
    })).rejects.toBe(revalidationError);
    expect(await readdir(context.root)).toEqual([".resource.txt.stage.tmp"]);
  });

  it("retains the quarantined stage and names it when removal fails", async () => {
    const context = await scenario("uncommitted-remove-fails", false);
    const removalError = new Error("unlink refused");
    const primary = new Error("publication failed");

    const error = await caught(remove(context, {
      committed: false,
      primary,
      dependencies: {
        removeStage: async () => {
          throw removalError;
        },
      },
    }));

    const [recovery] = await quarantineEntries(context.root, "quarantine");
    expect(await readFile(recovery!, "utf8")).toBe("published bytes");
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.cause).toBe(primary);
    expect(error.message).toContain("unlink refused");
    expect(error.message).toContain(`recovery retained at ${recovery!}`);
  });

  it("retains a captured stage it cannot verify and names the recovery path", async () => {
    const context = await scenario("uncommitted-unverifiable", false);
    const error = await caught(remove(context, {
      committed: false,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path.endsWith(".quarantine")) throw new Error("verification open failed");
          return open(path, flags);
        },
      },
    }));

    const [recovery] = await quarantineEntries(context.root, "quarantine");
    expect(await readFile(recovery!, "utf8")).toBe("published bytes");
    expect(error.message).toBe(`Publication stage cleanup failed; recovery retained at ${recovery!}`);
    expect((error as AggregateError).errors[0]).toMatchObject({
      message: `Publication stage changed during cleanup quarantine: ${recovery!}`,
    });
  });

  it("reconciles a removal that deleted the stage before reporting failure", async () => {
    const context = await scenario("uncommitted-remove-ambiguous", false);
    await expect(remove(context, {
      committed: false,
      dependencies: {
        removeStage: async (path) => {
          await unlink(path);
          throw new Error("unlink outcome unknown");
        },
      },
    })).resolves.toBeUndefined();
    expect(await readdir(context.root)).toEqual([]);
  });
});

describe("removeOwnedStage after a committed hard-link publication", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("removes the linked stage and keeps the destination as the only link", async () => {
    const context = await scenario("committed-owned", true);
    await expect(remove(context, { committed: true })).resolves.toBeUndefined();
    expect(await readdir(context.root)).toEqual(["resource.txt"]);
    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    expect(await links(context.destinationPath)).toBe(1n);
  });

  it("accepts a stage that is already gone when the destination is the only link", async () => {
    const context = await scenario("committed-stage-gone", true);
    await unlink(context.stagePath);
    await expect(remove(context, { committed: true })).resolves.toBeUndefined();
    expect(await readdir(context.root)).toEqual(["resource.txt"]);
  });

  it("restores a competitor that took the stage name and keeps the publication", async () => {
    const context = await scenario("committed-competitor", true);
    await unlink(context.stagePath);
    await writeFile(context.stagePath, "competitor", { flag: "wx" });

    await expect(remove(context, { committed: true })).resolves.toBeUndefined();

    expect(await readFile(context.stagePath, "utf8")).toBe("competitor");
    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    expect(await links(context.destinationPath)).toBe(1n);
  });

  it("keeps a committed publication when only the stage removal fails", async () => {
    const context = await scenario("committed-remove-fails", true);
    await expect(remove(context, {
      committed: true,
      dependencies: {
        removeStage: async () => {
          throw new Error("unlink refused");
        },
      },
    })).resolves.toBeUndefined();

    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    const [retained] = await quarantineEntries(context.root, "quarantine");
    expect(await readFile(retained!, "utf8")).toBe("published bytes");
  });

  it("keeps a committed publication when the stage cannot be quarantined but is still the owned link", async () => {
    const context = await scenario("committed-quarantine-fails", true);
    await expect(remove(context, {
      committed: true,
      dependencies: {
        quarantineFile: async () => {
          throw new Error("rename refused");
        },
      },
    })).resolves.toBeUndefined();

    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    expect(await links(context.destinationPath)).toBe(2n);
  });

  it("rolls the destination back when it fails verification after the stage was removed", async () => {
    const context = await scenario("committed-late-verification", true);
    const verificationError = new Error("verification open failed");
    let destinationOpens = 0;

    const error = await caught(remove(context, {
      committed: true,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path === context.destinationPath && ++destinationOpens === 2) throw verificationError;
          return open(path, flags);
        },
      },
    }));

    expect(error.message).toBe(
      `Publication destination changed after committed hard-link publication: ${context.destinationPath}`,
    );
    expect(error.cause).toBe(verificationError);
    expect(await readdir(context.root)).toEqual([]);
  });

  it("never deletes a foreign file that replaced the destination", async () => {
    const context = await scenario("committed-foreign-destination", true);
    await unlink(context.destinationPath);
    await writeFile(context.destinationPath, "user edit", { flag: "wx" });

    const error = await caught(remove(context, { committed: true }));

    expect(error).toBeInstanceOf(AggregateError);
    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(error.message).toContain("committed publication integrity rollback failed");
    expect(error.message).toContain("Committed publication destination was not owned exactly");
    expect(await readFile(context.destinationPath, "utf8")).toBe("user edit");
    expect(await readFile(context.stagePath, "utf8")).toBe("published bytes");
  });

  it("keeps the stage bytes when the committed destination vanished", async () => {
    const context = await scenario("committed-destination-gone", true);
    await unlink(context.destinationPath);

    const error = await caught(remove(context, { committed: true }));

    expect(error).toBeInstanceOf(AggregateError);
    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(error.message).toContain("Publication stage was not owned exactly");
    expect(await readFile(context.stagePath, "utf8")).toBe("published bytes");
  });

  it("keeps a verified committed publication when the quarantined stage cannot be verified", async () => {
    const context = await scenario("committed-unverifiable-stage", true);
    await remove(context, {
      committed: true,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path.endsWith(".quarantine")) throw new Error("verification open failed");
          return open(path, flags);
        },
      },
    });

    // The destination is ours (identity and bytes verified), so it stays published. The stage that
    // could not be verified is never removed: it stays in quarantine as the destination's second link.
    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    const [recovery] = await quarantineEntries(context.root, "quarantine");
    expect(await readFile(recovery!, "utf8")).toBe("published bytes");
    expect((await lstat(context.destinationPath)).nlink).toBe(2);
  });

  it("still rejects a destination with a foreign extra link when the quarantined stage cannot be verified", async () => {
    const context = await scenario("committed-unverifiable-stage-extra-link", true);
    const extra = join(context.root, "extra-name.txt");
    await link(context.destinationPath, extra);

    const error = await caught(remove(context, {
      committed: true,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path.endsWith(".quarantine")) throw new Error("verification open failed");
          return open(path, flags);
        },
      },
    }));

    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(await readFile(extra, "utf8")).toBe("published bytes");
  });

  it("rejects a foreign second link when the quarantine was moved away and replaced", async () => {
    const context = await scenario("committed-quarantine-replaced", true);
    const moved = join(context.root, "moved-away.txt");
    let replacement: { path: string; inode: bigint } | undefined;

    const error = await caught(remove(context, {
      committed: true,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path.endsWith(".quarantine")) {
            // Simulate a swap between capture and inspection: our quarantine inode moves to another
            // name (the destination keeps 2 links) and a directory takes the quarantine path.
            await rename(path, moved);
            replacement = await replaceWithDirectory(path);
            throw new Error("verification open failed");
          }
          return open(path, flags);
        },
      },
    }));

    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(await readFile(moved, "utf8")).toBe("published bytes");
    await expectReplacementUntouched(replacement);
  });

  it("takes the quarantine proof after the destination read, so a swap during that read fails closed", async () => {
    const context = await scenario("committed-quarantine-replaced-late", true);
    const moved = join(context.root, "moved-away.txt");
    let quarantinePath: string | undefined;
    let replacement: { path: string; inode: bigint } | undefined;

    const error = await caught(remove(context, {
      committed: true,
      dependencies: {
        openVerification: async (path, flags) => {
          if (path.endsWith(".quarantine")) {
            quarantinePath = path;
            throw new Error("verification open failed");
          }
          if (path === context.destinationPath && quarantinePath !== undefined && replacement === undefined) {
            // The quarantine still holds the second link before this read; it is swapped during it.
            await rename(quarantinePath, moved);
            replacement = await replaceWithDirectory(quarantinePath);
          }
          return open(path, flags);
        },
      },
    }));

    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(await readFile(moved, "utf8")).toBe("published bytes");
    await expectReplacementUntouched(replacement);
  });

  it("restores a destination that gained an unexpected extra link", async () => {
    const context = await scenario("committed-extra-link", true);
    const extra = join(context.root, "extra-name.txt");
    await link(context.destinationPath, extra);

    const error = await caught(remove(context, { committed: true }));

    expect(error.message).toMatch(/^Publication destination changed after committed hard-link publication: /);
    expect(await readFile(context.destinationPath, "utf8")).toBe("published bytes");
    expect(await readFile(extra, "utf8")).toBe("published bytes");
  });
});
