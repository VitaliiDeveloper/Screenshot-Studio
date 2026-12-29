// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { syncDirectoryBestEffort, type DirectoryHandle } from "./directory-sync.js";

describe("syncDirectoryBestEffort", () => {
  afterEach(removeTempRoots);

  it("syncs a real directory with the default opener", async () => {
    const directory = await makeTempRoot("directory-sync-");
    await expect(syncDirectoryBestEffort(directory)).resolves.toBeUndefined();
  });

  it("swallows an open failure", async () => {
    await expect(syncDirectoryBestEffort("/unused", async () => {
      throw Object.assign(new Error("denied"), { code: "EACCES" });
    })).resolves.toBeUndefined();
  });

  it("swallows sync and close failures and still closes the handle", async () => {
    let closed = 0;
    const handle: DirectoryHandle = {
      sync: async () => { throw new Error("fsync unsupported"); },
      close: async () => {
        closed += 1;
        throw new Error("close failed");
      },
    };
    await expect(syncDirectoryBestEffort("/unused", async () => handle)).resolves.toBeUndefined();
    expect(closed).toBe(1);
  });
});
