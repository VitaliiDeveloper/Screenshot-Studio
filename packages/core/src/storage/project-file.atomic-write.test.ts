// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { constants } from "node:fs";
import { open, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  projectRevision,
  readProjectSnapshot,
  serializeProject,
  writeProjectAtomic,
} from "./project-file.js";
import { project, workspace } from "./project-file-test-fixtures.js";

afterEach(removeTempRoots);

describe("project-file", () => {
  it("preserves the old project and cleans its owned stage after a stage write failure", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-write-fail-");
    const before = serializeProject(project("Before"));
    await writeFile(projectPath, before);
    const remove = vi.fn(async (path: string) => rm(path, { force: true }));

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "write-failure",
      openFile: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: async () => {
            await handle.writeFile("partial");
            throw new Error("stage write failed");
          },
          sync: () => handle.sync(),
          stat: handle.stat.bind(handle),
          close: () => handle.close(),
        };
      },
      remove,
    })).rejects.toThrow("stage write failed");

    expect(await readFile(projectPath, "utf8")).toBe(before);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("preserves the old project when a stage write rejects without an error value", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-falsy-write-fail-");
    const before = serializeProject(project("Before"));
    await writeFile(projectPath, before);

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "falsy-write-failure",
      openFile: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: () => Promise.reject(),
          sync: () => handle.sync(),
          stat: handle.stat.bind(handle),
          close: () => handle.close(),
        };
      },
    })).rejects.toBeUndefined();

    expect(await readFile(projectPath, "utf8")).toBe(before);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("preserves the old project and cleans its owned stage after a stage sync failure", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-sync-fail-");
    const before = serializeProject(project("Before"));
    const stage = join(directory, ".app-store-screenshots.json.sync-failure.tmp");
    await writeFile(projectPath, before);
    const remove = vi.fn(async (path: string) => rm(path, { force: true }));

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "sync-failure",
      openFile: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: (data) => handle.writeFile(data),
          sync: async () => { throw new Error("stage sync failed"); },
          stat: handle.stat.bind(handle),
          close: () => handle.close(),
        };
      },
      remove,
    })).rejects.toThrow("stage sync failed");

    expect(await readFile(projectPath, "utf8")).toBe(before);
    await expect(readProjectSnapshot(projectPath)).resolves.toEqual({
      project: project("Before"),
      revision: projectRevision(before),
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(stage);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("retains a failed stage when its opened handle identity cannot be verified", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-stage-stat-failure-");
    const stage = join(directory, ".app-store-screenshots.json.stat-failure.tmp");
    const before = serializeProject(project("Before"));
    await writeFile(projectPath, before);

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "stat-failure",
      openFile: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: handle.writeFile.bind(handle),
          sync: handle.sync.bind(handle),
          stat: async () => { throw new Error("stage stat failed"); },
          close: handle.close.bind(handle),
        };
      },
    })).rejects.toThrow(stage);

    expect(await readFile(stage, "utf8")).toBe("");
    expect(await readFile(projectPath, "utf8")).toBe(before);
  });

  it("preserves the old project and removes its stage after rename fails", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-rename-fail-");
    const before = serializeProject(project("Before"));
    await writeFile(projectPath, before);

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "rename-failure",
      move: async () => { throw new Error("rename failed"); },
    })).rejects.toThrow("rename failed");

    expect(await readFile(projectPath, "utf8")).toBe(before);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("uses unique sibling stages and leaves none after successful writes", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-unique-");
    const identifiers = ["first", "second"];
    const opened: string[] = [];

    for (const name of ["First", "Second"]) {
      await writeProjectAtomic(projectPath, project(name), {
        randomId: () => identifiers.shift()!,
        openFile: async (path, flags, mode) => {
          opened.push(path);
          return open(path, flags, mode);
        },
      });
    }

    expect(new Set(opened).size).toBe(2);
    expect(opened.every((path) => path.startsWith(`${directory}${sep}.`))).toBe(true);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
    await expect(readProjectSnapshot(projectPath)).resolves.toMatchObject({ project: { meta: { name: "Second" } } });
  });

  it("keeps a published write successful when directory sync is unavailable", async () => {
    const { projectPath } = await workspace("project-snapshot-directory-sync-");
    const close = vi.fn(async () => undefined);

    await expect(writeProjectAtomic(projectPath, project("Published"), {
      openDirectory: async () => ({
        sync: async () => { throw new Error("directory sync unsupported"); },
        close,
      }),
    })).resolves.toMatchObject({ project: { meta: { name: "Published" } } });

    await expect(readProjectSnapshot(projectPath)).resolves.toMatchObject({
      project: { meta: { name: "Published" } },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("never deletes a pre-existing unowned stage when exclusive open fails", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-owned-");
    const before = serializeProject(project("Before"));
    await writeFile(projectPath, before);
    const stage = join(directory, ".app-store-screenshots.json.collision.tmp");
    await writeFile(stage, "sentinel", { flag: "wx" });

    await expect(writeProjectAtomic(projectPath, project("After"), {
      randomId: () => "collision",
    })).rejects.toMatchObject({ code: "EEXIST" });

    expect(await readFile(projectPath, "utf8")).toBe(before);
    await expect(readProjectSnapshot(projectPath)).resolves.toEqual({
      project: project("Before"),
      revision: projectRevision(before),
    });
    expect(await readFile(stage, "utf8")).toBe("sentinel");
  });

  it("opens stages exclusively without following a pre-existing leaf", async () => {
    const { projectPath } = await workspace("project-snapshot-flags-");
    const flags: number[] = [];

    await writeProjectAtomic(projectPath, project(), {
      openFile: async (path, value, mode) => {
        flags.push(value as number);
        return open(path, value, mode);
      },
    });

    expect(flags[0]! & constants.O_EXCL).not.toBe(0);
    if (typeof constants.O_NOFOLLOW === "number") {
      expect(flags[0]! & constants.O_NOFOLLOW).not.toBe(0);
    }
  });
});
