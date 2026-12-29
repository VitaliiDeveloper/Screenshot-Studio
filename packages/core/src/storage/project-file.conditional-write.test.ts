// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, open, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  ProjectRevisionConflictError,
  projectRevision,
  readIdentifiedProjectSnapshot,
  serializeProject,
  type IdentifiedProjectSnapshot,
  type ProjectFileDependencies,
  type ProjectSnapshot,
} from "./project-file.js";
import * as projectFileModule from "./project-file.js";
import { project, workspace } from "./project-file-test-fixtures.js";

afterEach(removeTempRoots);

type ConditionalProjectWriter = (
  projectPath: string,
  nextProject: Project,
  expected: IdentifiedProjectSnapshot,
  dependencies?: ProjectFileDependencies,
) => Promise<ProjectSnapshot>;

function conditionalProjectWriter(): ConditionalProjectWriter {
  const writer = (projectFileModule as unknown as {
    writeProjectConditionalAtomic?: ConditionalProjectWriter;
  }).writeProjectConditionalAtomic;
  expect(writer).toBeTypeOf("function");
  return writer!;
}

describe("project-file", () => {
  it("retries Windows sharing violations and publishes the original stage atomically", async () => {
    const { directory, projectPath } = await workspace("project-conditional-sharing-retry-");
    await writeFile(projectPath, serializeProject(project("Observed")));
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    const sharingErrors = ["EPERM", "EACCES", "EBUSY"];
    let moves = 0;

    const saved = await conditionalProjectWriter()(projectPath, project("Later"), observed, {
      platform: "win32",
      move: async (source, destination) => {
        const code = sharingErrors[moves];
        moves += 1;
        if (code) throw Object.assign(new Error("Sharing violation"), { code });
        await rename(source, destination);
      },
    });

    expect(moves).toBe(4);
    expect(saved.project).toEqual(project("Later"));
    expect(await readFile(projectPath, "utf8")).toBe(serializeProject(saved.project));
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it.each(["bytes", "inode", "symlink", "hardlink"])("keeps a substituted stage (%s) after a Windows sharing violation", async (changed) => {
    const { directory, projectPath } = await workspace("project-conditional-stage-swap-");
    const stage = join(directory, ".app-store-screenshots.json.stage-swap.tmp");
    const displaced = join(directory, "displaced-stage.json");
    const outside = join(directory, "outside.json");
    const beforeBytes = serializeProject(project("Observed"));
    const foreignBytes = serializeProject(project("Foreign"));
    await writeFile(projectPath, beforeBytes);
    await writeFile(outside, foreignBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    let stageBytes = "";
    let moves = 0;

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      platform: "win32",
      randomId: () => "stage-swap",
      move: async (source, destination) => {
        moves += 1;
        if (moves > 1) return rename(source, destination);
        stageBytes = await readFile(source, "utf8");
        if (changed === "bytes") await writeFile(source, foreignBytes);
        if (changed === "inode") {
          await rename(source, displaced);
          await writeFile(source, stageBytes);
        }
        if (changed === "symlink") {
          await rename(source, displaced);
          await symlink(outside, source);
        }
        if (changed === "hardlink") await link(source, displaced);
        throw Object.assign(new Error("Sharing violation"), { code: "EPERM" });
      },
    })).rejects.toThrow(stage);

    expect(moves).toBe(1);
    expect(await readFile(projectPath, "utf8")).toBe(beforeBytes);
    expect(await readFile(outside, "utf8")).toBe(foreignBytes);
    expect(await readFile(stage, "utf8")).toBe(changed === "bytes" || changed === "symlink" ? foreignBytes : stageBytes);
    if (changed === "symlink") expect((await lstat(stage)).isSymbolicLink()).toBe(true);
    if (changed === "hardlink") expect((await lstat(stage)).nlink).toBe(2);
  });

  it("rejects an identical replacement introduced when the exclusive stage handle closes", async () => {
    const { directory, projectPath } = await workspace("project-conditional-stage-close-swap-");
    const stage = join(directory, ".app-store-screenshots.json.close-swap.tmp");
    const displaced = join(directory, "displaced-stage.json");
    const beforeBytes = serializeProject(project("Observed"));
    await writeFile(projectPath, beforeBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    let moves = 0;

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      randomId: () => "close-swap",
      openFile: async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        return {
          writeFile: handle.writeFile.bind(handle),
          sync: handle.sync.bind(handle),
          stat: handle.stat.bind(handle),
          close: async () => {
            await handle.close();
            const bytes = await readFile(path);
            await rename(path, displaced);
            await writeFile(path, bytes);
          },
        };
      },
      move: async (source, destination) => {
        moves += 1;
        await rename(source, destination);
      },
    })).rejects.toThrow(stage);

    expect(moves).toBe(0);
    expect(await readFile(projectPath, "utf8")).toBe(beforeBytes);
    expect(await readFile(stage)).toEqual(await readFile(displaced));
    // NTFS file ids exceed 2^53, so as numbers two neighbouring ids can round to the same value.
    expect((await lstat(stage, { bigint: true })).ino).not.toBe((await lstat(displaced, { bigint: true })).ino);
  });

  it("rejects a stage binding replaced during the destination revision check", async () => {
    const { directory, projectPath } = await workspace("project-conditional-destination-read-swap-");
    const stage = join(directory, ".app-store-screenshots.json.destination-read-swap.tmp");
    const displaced = join(directory, "displaced-stage.json");
    const beforeBytes = serializeProject(project("Observed"));
    await writeFile(projectPath, beforeBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    let moves = 0;

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      randomId: () => "destination-read-swap",
      openSnapshot: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          close: handle.close.bind(handle),
          readFile: async () => {
            const bytes = await readFile(stage);
            await rename(stage, displaced);
            await writeFile(stage, bytes);
            return handle.readFile();
          },
        };
      },
      move: async (source, destination) => {
        moves += 1;
        await rename(source, destination);
      },
    })).rejects.toThrow(stage);

    expect(moves).toBe(0);
    expect(await readFile(projectPath, "utf8")).toBe(beforeBytes);
    expect(await readFile(stage)).toEqual(await readFile(displaced));
  });

  it("retains a foreign stage when a competing project revision prevents publication", async () => {
    const { directory, projectPath } = await workspace("project-conditional-conflict-stage-swap-");
    const stage = join(directory, ".app-store-screenshots.json.conflict-stage-swap.tmp");
    const competitorBytes = serializeProject(project("Competitor"));
    const foreignBytes = serializeProject(project("Foreign"));
    await writeFile(projectPath, serializeProject(project("Observed")));
    const observed = await readIdentifiedProjectSnapshot(projectPath);

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      randomId: () => "conflict-stage-swap",
      beforeDestinationRevalidation: async () => {
        await writeFile(projectPath, competitorBytes);
      },
      openSnapshot: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          close: handle.close.bind(handle),
          readFile: async () => {
            await writeFile(stage, foreignBytes);
            return handle.readFile();
          },
        };
      },
    })).rejects.toMatchObject({
      cause: expect.any(ProjectRevisionConflictError),
      message: expect.stringContaining(stage),
    });

    expect(await readFile(projectPath, "utf8")).toBe(competitorBytes);
    expect(await readFile(stage, "utf8")).toBe(foreignBytes);
  });

  it.each(["revision", "identity"])("revalidates the destination %s before retrying a Windows sharing violation", async (changed) => {
    const { directory, projectPath } = await workspace("project-conditional-sharing-conflict-");
    const beforeBytes = serializeProject(project("Observed"));
    const competitorBytes = changed === "revision" ? serializeProject(project("Competitor")) : beforeBytes;
    await writeFile(projectPath, beforeBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    let moves = 0;

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      platform: "win32",
      move: async () => {
        moves += 1;
        if (changed === "revision") await writeFile(projectPath, competitorBytes);
        else {
          const replacement = join(directory, ".competitor.tmp");
          await writeFile(replacement, competitorBytes);
          await rename(replacement, projectPath);
        }
        throw Object.assign(new Error("Sharing violation"), { code: "EPERM" });
      },
    })).rejects.toBeInstanceOf(ProjectRevisionConflictError);

    expect(moves).toBe(1);
    expect(await readFile(projectPath, "utf8")).toBe(competitorBytes);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it.each([
    { platform: "win32" as const, code: "EPERM", attempts: 7 },
    { platform: "win32" as const, code: "EIO", attempts: 1 },
    { platform: "linux" as const, code: "EPERM", attempts: 1 },
  ])("fails closed after $attempts rename attempt(s) for $platform $code", async ({ platform, code, attempts }) => {
    const { directory, projectPath } = await workspace("project-conditional-sharing-failure-");
    const beforeBytes = serializeProject(project("Observed"));
    await writeFile(projectPath, beforeBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);
    const failure = Object.assign(new Error("Rename failed"), { code });
    let moves = 0;

    await expect(conditionalProjectWriter()(projectPath, project("Later"), observed, {
      platform,
      move: async () => { moves += 1; throw failure; },
    })).rejects.toBe(failure);

    expect(moves).toBe(attempts);
    expect(await readFile(projectPath, "utf8")).toBe(beforeBytes);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("rejects an atomic replacement after the observed snapshot and preserves the newer bytes", async () => {
    const { directory, projectPath } = await workspace("project-conditional-atomic-swap-");
    const competitorStage = join(directory, ".competitor.tmp");
    const beforeBytes = serializeProject(project("Observed"));
    const competitorBytes = serializeProject(project("CLI winner"));
    await writeFile(projectPath, beforeBytes);
    await writeFile(competitorStage, competitorBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);

    await expect(conditionalProjectWriter()(projectPath, project("Editor loser"), observed, {
      beforeDestinationRevalidation: async () => {
        await rename(competitorStage, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toMatchObject({
      name: "ProjectRevisionConflictError",
      expected: projectRevision(beforeBytes),
      actual: projectRevision(competitorBytes),
    });

    expect(await readFile(projectPath, "utf8")).toBe(competitorBytes);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("rejects an in-place byte change after the observed snapshot and preserves the newer bytes", async () => {
    const { directory, projectPath } = await workspace("project-conditional-in-place-");
    const beforeBytes = serializeProject(project("Observed"));
    const competitorBytes = serializeProject(project("In-place winner"));
    await writeFile(projectPath, beforeBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);

    await expect(conditionalProjectWriter()(projectPath, project("Editor loser"), observed, {
      beforeDestinationRevalidation: async () => {
        await writeFile(projectPath, competitorBytes);
      },
    } as ProjectFileDependencies)).rejects.toBeInstanceOf(ProjectRevisionConflictError);

    expect(await readFile(projectPath, "utf8")).toBe(competitorBytes);
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("rejects a symlink introduced before conditional replacement without following it", async () => {
    const { directory, projectPath } = await workspace("project-conditional-symlink-");
    const displacedPath = join(directory, "displaced.json");
    const outsidePath = join(directory, "outside.json");
    const outsideBytes = serializeProject(project("Outside sentinel"));
    await writeFile(projectPath, serializeProject(project("Observed")));
    await writeFile(outsidePath, outsideBytes);
    const observed = await readIdentifiedProjectSnapshot(projectPath);

    await expect(conditionalProjectWriter()(projectPath, project("Editor loser"), observed, {
      beforeDestinationRevalidation: async () => {
        await rename(projectPath, displacedPath);
        await symlink(outsidePath, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toThrow(/symbolic link|no.follow/i);

    expect((await lstat(projectPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(outsidePath, "utf8")).toBe(outsideBytes);
    expect((await readdir(directory)).filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
  });
});
