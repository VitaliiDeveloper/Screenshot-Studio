// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, readFile, readdir, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  projectRevision,
  readIdentifiedProjectSnapshot,
  readProjectSnapshot,
  serializeProject,
  type ProjectFileDependencies,
  type ProjectSnapshot,
} from "./project-file.js";
import * as projectFileModule from "./project-file.js";
import { project, workspace } from "./project-file-test-fixtures.js";

afterEach(removeTempRoots);

function creationStagePath(directory: string, token: string): string {
  return join(directory, `.app-store-screenshots.json.${token}.tmp`);
}

function creationIntentPath(directory: string, token: string): string {
  return join(directory, `.app-store-screenshots.json.${token}.create-intent.json`);
}

async function writeCreationIntent(
  projectPath: string,
  stagePath: string,
  token: string,
  bytes: string,
  overrides: { revision?: string; inode?: string } = {},
): Promise<string> {
  const stageStats = await stat(stagePath, { bigint: true });
  const intentPath = creationIntentPath(dirname(projectPath), token);
  const intent = {
    version: 1,
    token,
    projectFile: basename(projectPath),
    stageFile: basename(stagePath),
    revision: overrides.revision ?? projectRevision(bytes),
    identity: {
      device: stageStats.dev.toString(),
      inode: overrides.inode ?? stageStats.ino.toString(),
    },
  };
  await writeFile(intentPath, `${JSON.stringify(intent)}\n`);
  return intentPath;
}

type ProjectCreator = (
  projectPath: string,
  nextProject: Project,
  dependencies?: ProjectFileDependencies,
) => Promise<ProjectSnapshot>;

function projectCreator(): ProjectCreator {
  const creator = (projectFileModule as unknown as {
    createProjectAtomic?: ProjectCreator;
  }).createProjectAtomic;
  expect(creator).toBeTypeOf("function");
  return creator!;
}

describe("project-file", () => {
  it("uses no-replace publication when a dangling symlink appears before project creation", async () => {
    const { directory, projectPath } = await workspace("project-create-dangling-symlink-");
    const danglingTarget = join(directory, "missing-target.json");

    await expect(projectCreator()(projectPath, project("Creator"), {
      beforeCreatePublication: async () => {
        await symlink(danglingTarget, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toMatchObject({ code: "EEXIST" });

    expect((await lstat(projectPath)).isSymbolicLink()).toBe(true);
    await expect(readFile(projectPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await readdir(directory)).filter((entry) => entry.endsWith(".tmp"))).toEqual([]);
  });

  it("preserves and rejects a same-inode UUID stage lookalike without an ownership intent", async () => {
    const { directory, projectPath } = await workspace("project-create-stage-lookalike-");
    const token = "2f791b2a-430c-49e1-a021-9a0b68da10f4";
    const stagePath = creationStagePath(directory, token);
    const bytes = serializeProject(project("User hard link"));
    await writeFile(projectPath, bytes);
    await link(projectPath, stagePath);
    expect((await stat(projectPath)).nlink).toBe(2);

    await expect(readIdentifiedProjectSnapshot(projectPath)).rejects.toThrow(/hard links/i);

    expect(await readFile(stagePath, "utf8")).toBe(bytes);
    expect((await stat(projectPath)).nlink).toBe(2);
  });

  it("recovers a genuine crash state only when its durable intent matches", async () => {
    const { directory, projectPath } = await workspace("project-create-crash-recovery-");
    const token = "e7f9f78a-42e8-4914-9910-4161d7f99c78";
    const stagePath = creationStagePath(directory, token);
    const bytes = serializeProject(project("Crash survivor"));
    await writeFile(projectPath, bytes);
    await link(projectPath, stagePath);
    const intentPath = await writeCreationIntent(projectPath, stagePath, token, bytes);

    await expect(readIdentifiedProjectSnapshot(projectPath)).resolves.toMatchObject({
      project: { meta: { name: "Crash survivor" } },
    });

    await expect(lstat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await stat(projectPath)).nlink).toBe(1);
  });

  it("fails closed and preserves a crash stage when its intent is malformed", async () => {
    const { directory, projectPath } = await workspace("project-create-malformed-intent-");
    const token = "9549a1f0-b311-4833-99b0-a884e841feee";
    const stagePath = creationStagePath(directory, token);
    const intentPath = creationIntentPath(directory, token);
    const bytes = serializeProject(project("Malformed intent"));
    await writeFile(projectPath, bytes);
    await link(projectPath, stagePath);
    await writeFile(intentPath, "{not-json\n");

    await expect(readIdentifiedProjectSnapshot(projectPath)).rejects.toThrow(/hard links/i);

    expect(await readFile(stagePath, "utf8")).toBe(bytes);
    expect(await readFile(intentPath, "utf8")).toBe("{not-json\n");
  });

  it("fails closed and preserves a crash stage when its intent revision mismatches", async () => {
    const { directory, projectPath } = await workspace("project-create-mismatched-intent-");
    const token = "9e817a9a-0ed7-43ca-9c4f-19779247ea49";
    const stagePath = creationStagePath(directory, token);
    const bytes = serializeProject(project("Mismatched intent"));
    await writeFile(projectPath, bytes);
    await link(projectPath, stagePath);
    const intentPath = await writeCreationIntent(projectPath, stagePath, token, bytes, {
      revision: "0".repeat(64),
    });

    await expect(readIdentifiedProjectSnapshot(projectPath)).rejects.toThrow(/hard links/i);

    expect(await readFile(stagePath, "utf8")).toBe(bytes);
    await expect(lstat(intentPath)).resolves.toBeDefined();
  });

  it("fails closed and preserves a crash stage when its intent identity mismatches", async () => {
    const { directory, projectPath } = await workspace("project-create-mismatched-identity-");
    const token = "6a58a32b-a347-40c8-bf2e-8b7306cf99c1";
    const stagePath = creationStagePath(directory, token);
    const bytes = serializeProject(project("Mismatched identity"));
    await writeFile(projectPath, bytes);
    await link(projectPath, stagePath);
    const intentPath = await writeCreationIntent(projectPath, stagePath, token, bytes, {
      inode: "0",
    });

    await expect(readIdentifiedProjectSnapshot(projectPath)).rejects.toThrow(/hard links/i);

    expect(await readFile(stagePath, "utf8")).toBe(bytes);
    await expect(lstat(intentPath)).resolves.toBeDefined();
  });

  it("removes a stale matching intent after the published stage was already unlinked", async () => {
    const { directory, projectPath } = await workspace("project-create-stale-intent-");
    const token = "eb29661b-7ea6-49f6-956e-e77594384d42";
    const stagePath = creationStagePath(directory, token);
    const intentPath = creationIntentPath(directory, token);
    const remove = async (path: string) => {
      if (path === intentPath) throw new Error("intent cleanup failed");
      await rm(path, { force: true });
    };

    await projectCreator()(projectPath, project("Published"), {
      randomId: () => token,
      remove,
    });

    await expect(lstat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(intentPath)).resolves.toBeDefined();
    expect((await stat(projectPath)).nlink).toBe(1);

    await expect(readProjectSnapshot(projectPath)).resolves.toMatchObject({
      project: { meta: { name: "Published" } },
    });

    await expect(lstat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("does not delete an unowned replacement swapped into the intent namespace", async () => {
    const { directory, projectPath } = await workspace("project-create-intent-namespace-swap-");
    const token = "2cf51c7b-b69d-4fc9-8a10-29fe42b54056";
    const stagePath = creationStagePath(directory, token);
    const intentPath = creationIntentPath(directory, token);
    const displacedIntent = join(directory, "displaced-intent.json");

    await expect(projectCreator()(projectPath, project("Rejected"), {
      randomId: () => token,
      beforeCreatePublication: async () => {
        await rename(intentPath, displacedIntent);
        await writeFile(intentPath, "user sentinel");
      },
    })).rejects.toThrow(/intent|publication file/i);

    expect(await readFile(intentPath, "utf8")).toBe("user sentinel");
    await expect(lstat(displacedIntent)).resolves.toBeDefined();
    await expect(lstat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(projectPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports success when stage cleanup fails after no-replace publication commits", async () => {
    const { directory, projectPath } = await workspace("project-create-cleanup-failure-");
    const stagePath = join(
      directory,
      ".app-store-screenshots.json.8acfe6fb-f2d3-40de-804e-4b116bf6c0ab.tmp",
    );
    const intentPath = creationIntentPath(
      directory,
      "8acfe6fb-f2d3-40de-804e-4b116bf6c0ab",
    );
    const remove = vi.fn(async () => { throw new Error("stage cleanup failed"); });

    await expect(projectCreator()(projectPath, project("Committed"), {
      randomId: () => "8acfe6fb-f2d3-40de-804e-4b116bf6c0ab",
      remove,
    })).resolves.toMatchObject({ project: { meta: { name: "Committed" } } });

    const destinationBytes = await readFile(projectPath, "utf8");
    expect(JSON.parse(destinationBytes)).toMatchObject({ meta: { name: "Committed" } });
    expect(await readFile(stagePath, "utf8")).toBe(destinationBytes);
    await expect(lstat(intentPath)).resolves.toBeDefined();
    expect(remove).toHaveBeenCalledWith(stagePath);

    await expect(readProjectSnapshot(projectPath)).resolves.toMatchObject({
      project: { meta: { name: "Committed" } },
    });
    await expect(lstat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect((await stat(projectPath)).nlink).toBe(1);
  });
});
