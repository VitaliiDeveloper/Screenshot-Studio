// SPDX-License-Identifier: Apache-2.0
import { lstat, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Project } from "@screenshot-studio/core/model";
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
import { removeTempRoots } from "@screenshot-studio/core/test-support";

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
