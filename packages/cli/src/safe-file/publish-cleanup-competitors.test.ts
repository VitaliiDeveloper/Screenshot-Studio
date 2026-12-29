// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, readFile, rename, unlink, writeFile } from "node:fs/promises";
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
  it("rejects a stage replacement that leaves an unaccounted publication alias", async () => {
    const root = await makeTempRoot("safe-file-published-cleanup-quarantine-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldStage = join(root, "held-stage");
    let stagePath = "";
    let quarantinePath = "";
    let cleanupSwapped = false;

    const replaceStage = async (): Promise<void> => {
      await rename(stagePath, heldStage);
      await writeFile(stagePath, "cleanup competitor", { flag: "wx" });
      cleanupSwapped = true;
    };

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "cleanup-quarantine",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      quarantineFile: async (source, target) => {
        if (!cleanupSwapped && source === stagePath) await replaceStage();
        if (source === stagePath) quarantinePath = target;
        await rename(source, target);
      },
      removeStage: async (path) => {
        if (!cleanupSwapped && path === stagePath) await replaceStage();
        await unlink(path);
      },
    })).rejects.toThrow(/destination.*changed|rollback failed/i);

    expect(cleanupSwapped).toBe(true);
    expect(await readFile(stagePath, "utf8")).toBe("cleanup competitor");
    expect(await readFile(quarantinePath, "utf8")).toBe("cleanup competitor");
    expect(await readFile(heldStage, "utf8")).toBe("published bytes");
    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("keeps a valid committed destination when its stage link is replaced during cleanup", async () => {
    const root = await makeTempRoot("safe-file-published-cleanup-unlinked-stage-");
    const destination = await canonicalDestination(root, "resource.txt");
    let stagePath = "";
    let quarantinePath = "";
    let swapped = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "cleanup-unlinked-stage",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      quarantineFile: async (source, target) => {
        if (!swapped && source === stagePath) {
          await unlink(source);
          await writeFile(source, "cleanup competitor", { flag: "wx" });
          quarantinePath = target;
          swapped = true;
        }
        await rename(source, target);
      },
    })).resolves.toEqual({
      path: destination,
      created: true,
    });

    expect(swapped).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(stagePath, "utf8")).toBe("cleanup competitor");
    expect(await readFile(quarantinePath, "utf8")).toBe("cleanup competitor");
  });

  it("rejects extra aliases when a cleanup competitor hides the committed stage link", async () => {
    const root = await makeTempRoot("safe-file-published-hidden-alias-");
    const destination = await canonicalDestination(root, "resource.txt");
    const heldStage = join(root, "held-stage");
    const alias = join(root, "attacker-alias");
    let stagePath = "";
    let swapped = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "hidden-alias",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      quarantineFile: async (source, target) => {
        if (!swapped && source === stagePath) {
          await rename(source, heldStage);
          await link(heldStage, alias);
          await writeFile(source, "cleanup competitor", { flag: "wx" });
          swapped = true;
        }
        await rename(source, target);
      },
    })).rejects.toThrow(/destination.*changed|rollback failed/i);

    expect(swapped).toBe(true);
    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(heldStage, "utf8")).toBe("published bytes");
    expect(await readFile(alias, "utf8")).toBe("published bytes");
    expect(await readFile(stagePath, "utf8")).toBe("cleanup competitor");
  });

  it("rejects a single hidden alias when a cleanup competitor replaces an unlinked stage", async () => {
    const root = await makeTempRoot("safe-file-published-hidden-single-alias-");
    const destination = await canonicalDestination(root, "resource.txt");
    const alias = join(root, "attacker-alias");
    let stagePath = "";
    let swapped = false;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "hidden-single-alias",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      quarantineFile: async (source, target) => {
        if (!swapped && source === stagePath) {
          await unlink(source);
          await link(destination, alias);
          await writeFile(source, "cleanup competitor", { flag: "wx" });
          swapped = true;
        }
        await rename(source, target);
      },
    })).rejects.toThrow(/destination.*changed|rollback failed/i);

    expect(swapped).toBe(true);
    expect(await readFile(alias, "utf8")).toBe("published bytes");
    expect(await readFile(stagePath, "utf8")).toBe("cleanup competitor");
  });
});
