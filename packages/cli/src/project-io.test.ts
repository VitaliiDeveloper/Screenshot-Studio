// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, mkdir, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ProjectRevisionConflictError,
  type ProjectFileDependencies,
} from "@screenshot-studio/core/storage";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  DEFAULT_PROJECT_FILENAME,
  loadProjectFile,
  loadProjectSnapshot,
  resolveProjectPath,
  updateProjectFile,
  writeProjectFile,
} from "./project-io.js";
import { captureImportIntentPath } from "./capture-import-recovery.js";
import { sampleProject, temporaryDirectory } from "./project-io-test-support.js";

afterEach(removeTempRoots);

describe("project IO", () => {
  it("blocks Project mutations while capture-import recovery is malformed", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const exact = JSON.stringify(sampleProject());
    await writeFile(projectPath, exact);
    await writeFile(captureImportIntentPath(projectPath), "{}\n");

    await expect(updateProjectFile(projectPath, (current) => ({
      project: { ...current, meta: { ...current.meta, name: "Blocked" } },
      value: undefined,
    }))).rejects.toThrow(/invalid capture import recovery intent/i);
    await expect(writeProjectFile(projectPath, {
      ...sampleProject(),
      meta: { ...sampleProject().meta, name: "Direct write blocked" },
    })).rejects.toThrow(/invalid capture import recovery intent/i);

    expect(await readFile(projectPath, "utf8")).toBe(exact);
  });

  it("resolves the canonical project filename by default", () => {
    expect(DEFAULT_PROJECT_FILENAME).toBe("app-store-screenshots.json");
    expect(resolveProjectPath({})).toBe(resolve(DEFAULT_PROJECT_FILENAME));
  });

  it("accepts the project folder as --project", async () => {
    const dir = await temporaryDirectory();
    expect(() => resolveProjectPath({ project: dir })).toThrow(/^No app-store-screenshots\.json in .+ or its screenshot-studio subfolder$/);
    expect(resolveProjectPath({ project: join(dir, "other.json") })).toBe(join(dir, "other.json"));

    const nested = join(dir, "screenshot-studio", DEFAULT_PROJECT_FILENAME);
    await mkdir(join(dir, "screenshot-studio"));
    await writeFile(nested, "{}");
    expect(resolveProjectPath({ project: dir })).toBe(nested);

    await writeFile(join(dir, DEFAULT_PROJECT_FILENAME), "{}");
    expect(resolveProjectPath({ project: dir })).toBe(join(dir, DEFAULT_PROJECT_FILENAME));
  });

  it("loads a strict project JSON file", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const project = sampleProject();
    await writeFile(projectPath, JSON.stringify(project), "utf8");

    await expect(loadProjectFile(projectPath)).resolves.toEqual(project);
  });

  it("writes pretty project JSON with a trailing newline", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");

    await writeProjectFile(projectPath, sampleProject());

    const text = await readFile(projectPath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(text).toContain('  "screens": [');
    await expect(loadProjectFile(projectPath)).resolves.toEqual(sampleProject());
  });

  it("writes through a symlink alias without replacing the symlink", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const aliasPath = join(dir, "project-alias.json");
    await writeFile(projectPath, JSON.stringify(sampleProject()), "utf8");
    await symlink(projectPath, aliasPath);
    const renamed = sampleProject();
    renamed.meta.name = "Written through alias";

    await writeProjectFile(aliasPath, renamed);

    expect((await lstat(aliasPath)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(await readFile(projectPath, "utf8"))).toMatchObject({
      meta: { name: "Written through alias" },
    });
  });

  it("does not erase a regular project atomically replaced after writeProjectFile observes it", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const competitorStage = join(dir, ".cli-winner.tmp");
    await writeProjectFile(projectPath, sampleProject());
    const cliWinner = sampleProject();
    cliWinner.meta.name = "Concurrent CLI winner";
    const cliBytes = `${JSON.stringify(cliWinner, null, 2)}\n`;
    await writeFile(competitorStage, cliBytes);
    const editorLoser = sampleProject();
    editorLoser.meta.name = "Observed writer loser";

    await expect(writeProjectFile(projectPath, editorLoser, {
      beforeDestinationRevalidation: async () => {
        await rename(competitorStage, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toBeInstanceOf(ProjectRevisionConflictError);

    expect(await readFile(projectPath, "utf8")).toBe(cliBytes);
  });

  it("does not replace a dangling symlink introduced after missing-file classification", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const missingTarget = join(dir, "missing-target.json");

    await expect(writeProjectFile(projectPath, sampleProject(), {
      beforeCreatePublication: async () => {
        await symlink(missingTarget, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toMatchObject({ code: "EEXIST" });

    expect((await lstat(projectPath)).isSymbolicLink()).toBe(true);
    await expect(readFile(projectPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("recovers a committed create after stage cleanup fails and keeps it mutable", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const stagePath = join(
      dir,
      ".app-store-screenshots.json.90957ba2-ce0f-4873-b075-c64b47353393.tmp",
    );
    const intentPath = join(
      dir,
      ".app-store-screenshots.json.90957ba2-ce0f-4873-b075-c64b47353393.create-intent.json",
    );
    const remove = async () => { throw new Error("stage cleanup failed"); };

    await writeProjectFile(projectPath, sampleProject(), {
      randomId: () => "90957ba2-ce0f-4873-b075-c64b47353393",
      remove,
    });

    await expect(lstat(intentPath)).resolves.toBeDefined();
    await expect(loadProjectFile(projectPath)).resolves.toEqual(sampleProject());
    await expect(lstat(stagePath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(intentPath)).rejects.toMatchObject({ code: "ENOENT" });
    const updated = sampleProject();
    updated.meta.name = "Recovered and mutable";
    await writeProjectFile(projectPath, updated);
    await expect(loadProjectFile(projectPath)).resolves.toEqual(updated);
  });

  it("loads a project together with its exact persisted revision", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());

    const snapshot = await loadProjectSnapshot(projectPath);
    expect(snapshot.project).toEqual(sampleProject());
    expect(snapshot.revision).toMatch(/^[a-f0-9]{64}$/);
  });
});
