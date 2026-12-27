// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { publishFileSafely } from "../safe-file-publisher.js";
import {
  utf8,
  publishWithDependencies,
  canonicalDestination,
} from "./test-support.js";

afterEach(removeTempRoots);

describe("publishFileSafely", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("returns created false when replacing an existing regular file", async () => {
    const root = await makeTempRoot("safe-file-replace-existing-");
    const destination = join(root, "resource.txt");
    await writeFile(destination, "old bytes");

    await expect(publishFileSafely({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    })).resolves.toEqual({ path: await canonicalDestination(root, "resource.txt"), created: false });

    expect(await readFile(destination, "utf8")).toBe("new bytes");
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("rejects replacement publication when the moved destination bytes change", async () => {
    const root = await makeTempRoot("safe-file-replace-destination-binding-");
    const destination = join(root, "resource.txt");
    await writeFile(destination, "old bytes");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "replace-destination-binding",
      moveFile: async (source, target) => {
        await rename(source, target);
        await writeFile(target, "competitor bytes");
      },
    })).rejects.toThrow(/destination.*changed/i);

    expect(await readFile(destination, "utf8")).toBe("competitor bytes");
  });

  it("reconciles a replacement rename that commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-replace-ambiguous-commit-");
    const destination = await canonicalDestination(root, "resource.txt");
    await writeFile(destination, "old bytes");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "replace-ambiguous-commit",
      moveFile: async (source, target) => {
        await rename(source, target);
        throw new Error("rename completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: false });

    expect(await readFile(destination, "utf8")).toBe("new bytes");
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("reconciles committed replacement when a competitor occupies the old stage name", async () => {
    const root = await makeTempRoot("safe-file-replace-ambiguous-stage-competitor-");
    const destination = await canonicalDestination(root, "resource.txt");
    let stagePath = "";
    await writeFile(destination, "old bytes");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "replace-ambiguous-stage-competitor",
      beforePublication: async (context) => {
        stagePath = context.stagePath;
      },
      moveFile: async (source, target) => {
        await rename(source, target);
        await writeFile(source, "competitor", { flag: "wx" });
        throw new Error("rename completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: false });

    expect(await readFile(destination, "utf8")).toBe("new bytes");
    expect(await readFile(stagePath, "utf8")).toBe("competitor");
  });

  it("returns created true when replacement mode creates a missing file", async () => {
    const root = await makeTempRoot("safe-file-replace-create-");
    const destination = join(root, "resource.txt");

    await expect(publishFileSafely({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    })).resolves.toEqual({ path: await canonicalDestination(root, "resource.txt"), created: true });

    expect(await readFile(destination, "utf8")).toBe("new bytes");
  });

  it("reconciles a replace-mode hard link that commits before throwing", async () => {
    const root = await makeTempRoot("safe-file-replace-link-ambiguous-commit-");
    const destination = await canonicalDestination(root, "resource.txt");

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      randomId: () => "replace-link-ambiguous-commit",
      linkFile: async (source, target) => {
        await link(source, target);
        throw new Error("replace link completion unknown");
      },
    })).resolves.toEqual({ path: destination, created: true });

    expect(await readFile(destination, "utf8")).toBe("new bytes");
    expect(await readdir(root)).toEqual(["resource.txt"]);
  });

  it("still reports created true when a transient replacement collision disappears", async () => {
    const root = await makeTempRoot("safe-file-replace-transient-collision-");
    const destination = join(root, "resource.txt");
    let linkCalls = 0;

    await expect(publishWithDependencies({
      root,
      relativePath: "resource.txt",
      bytes: utf8("new bytes"),
      replace: true,
    }, {
      linkFile: async (source, target) => {
        linkCalls += 1;
        if (linkCalls === 1) {
          throw Object.assign(new Error("transient collision"), { code: "EEXIST" });
        }
        await link(source, target);
      },
      moveFile: async () => { throw new Error("must not replace an absent leaf"); },
    })).resolves.toEqual({
      path: await canonicalDestination(root, "resource.txt"),
      created: true,
    });

    expect(linkCalls).toBe(2);
    expect(await readFile(destination, "utf8")).toBe("new bytes");
  });
});
