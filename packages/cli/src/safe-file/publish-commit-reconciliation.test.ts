// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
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
  it("reconciles a hard-link publication that commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-link-ambiguous-commit-");
    const destination = await canonicalDestination(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "link-ambiguous-commit",
      linkFile: async (source, target) => {
        await link(source, target);
        throw new Error("link completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("reconciles committed hard-link publication when a competitor occupies the old stage name", async () => {
    const root = await makeTempRoot("safe-file-link-ambiguous-stage-competitor-");
    const destination = await canonicalDestination(root, "resource.txt");
    let stagePath = "";

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "link-ambiguous-stage-competitor",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      linkFile: async (source, target) => {
        await link(source, target);
        await unlink(source);
        await writeFile(source, "competitor", { flag: "wx" });
        throw new Error("link completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(stagePath, "utf8")).toBe("competitor");
  });

  it("retains a publication error when owned-stage cleanup also fails", async () => {
    const root = await makeTempRoot("safe-file-cleanup-failure-");
    const destination = join(root, "resource.txt");
    await writeFile(destination, "old bytes");

    let recoveryPath = "";
    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "cleanup-failure",
      moveFile: async () => { throw new Error("primary publication failed"); },
      quarantineFile: async (source, target) => {
        recoveryPath = target;
        await rename(source, target);
      },
      removeStage: async () => { throw new Error("stage cleanup failed"); },
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AggregateError);
    expect(error).toMatchObject({ cause: expect.objectContaining({ message: "primary publication failed" }) });
    expect((error as AggregateError).errors[0]).toMatchObject({ message: "primary publication failed" });
    expect((error as Error).message).toMatch(/primary publication failed.*stage cleanup failed/);
    expect((error as Error).message).toContain(recoveryPath);
    expect((error as Error).message).toMatch(/recovery retained/i);
    expect(await readFile(destination, "utf8")).toBe("old bytes");
    expect(await readFile(recoveryPath, "utf8")).toBe("new bytes");
  });

  it("reconciles noncommitted stage cleanup when unlink commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-cleanup-ambiguous-unlink-");
    const destination = join(root, "resource.txt");
    let recoveryPath = "";
    await writeFile(destination, "old bytes");

    const error = await publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "cleanup-ambiguous-unlink",
      moveFile: async () => { throw new Error("primary publication failed"); },
      quarantineFile: async (source, target) => {
        recoveryPath = target;
        await rename(source, target);
      },
      removeStage: async (path) => {
        await unlink(path);
        throw new Error("stage cleanup completion unknown");
      },
    }).catch((caught: unknown) => caught);

    expect(error).toMatchObject({ message: "primary publication failed" });
    expect(error).not.toBeInstanceOf(AggregateError);
    expect(await readFile(destination, "utf8")).toBe("old bytes");
    await expect(lstat(recoveryPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports successful hard-link publication even when owned-stage cleanup fails", async () => {
    const root = await makeTempRoot("safe-file-published-cleanup-failure-");
    const destination = join(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "published-cleanup-failure",
      removeStage: async () => { throw new Error("stage cleanup failed"); },
    })).resolves.toEqual({
      path: await canonicalDestination(root, "resource.txt"),
      created: true,
    });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    const entries = await readdir(root);
    expect(entries).toContain("resource.txt");
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry !== "resource.txt")).toMatch(
      /^\.resource\.txt\.published-cleanup-failure\.tmp\.[0-9a-f-]+\.quarantine$/,
    );
  });

  it("keeps committed success when stage quarantine fails before rename", async () => {
    const root = await makeTempRoot("safe-file-published-quarantine-pre-failure-");
    const destination = await canonicalDestination(root, "resource.txt");
    let stagePath = "";

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "quarantine-pre-failure",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      quarantineFile: async () => {
        throw new Error("stage quarantine failed before rename");
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(stagePath, "utf8")).toBe("published bytes");
  });

  it("keeps committed success when stage quarantine commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-published-quarantine-post-failure-");
    const destination = await canonicalDestination(root, "resource.txt");
    let quarantinePath = "";

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "quarantine-post-failure",
      quarantineFile: async (source, target) => {
        quarantinePath = target;
        await rename(source, target);
        throw new Error("stage quarantine completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    await expect(lstat(quarantinePath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not use a predictable quarantine path that a competitor can preoccupy", async () => {
    const root = await makeTempRoot("safe-file-published-private-quarantine-");
    const destination = await canonicalDestination(root, "resource.txt");
    let predictableQuarantine = "";

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("published bytes"),
    }, {
      randomId: () => "private-quarantine",
      beforePublication: async ({ stagePath }) => {
        predictableQuarantine = `${stagePath}.quarantine`;
        await writeFile(predictableQuarantine, "competitor", { flag: "wx" });
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("published bytes");
    expect(await readFile(predictableQuarantine, "utf8")).toBe("competitor");
  });
});
