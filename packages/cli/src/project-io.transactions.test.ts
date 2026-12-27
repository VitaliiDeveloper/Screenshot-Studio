// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ProjectRevisionConflictError,
  type ProjectFileDependencies,
} from "@screenshot-studio/core/storage";
import type { Project } from "@screenshot-studio/core/model";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  loadProjectFile,
  loadProjectSnapshot,
  updateProjectFile,
  writeProjectFile,
} from "./project-io.js";
import { sampleProject, temporaryDirectory } from "./project-io-test-support.js";

afterEach(removeTempRoots);

describe("project IO", () => {
  it("rejects a stale expected revision inside the project mutation lease", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());

    await expect(updateProjectFile(
      projectPath,
      (project) => ({
        project: { ...project, meta: { ...project.meta, name: "Stale update" } },
        value: undefined,
      }),
      {},
      {},
      { expectedRevision: "stale-revision" },
    )).rejects.toBeInstanceOf(ProjectRevisionConflictError);

    expect((await loadProjectFile(projectPath)).meta.name).toBe("CLI Project");
  });

  it("runs registered rollbacks in reverse order after the updater fails", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const primary = new Error("updater failed");
    const order: string[] = [];

    await expect(updateProjectFile(projectPath, (_project, transaction) => {
      transaction.onRollback(() => { order.push("first"); });
      transaction.onRollback(async () => {
        await Promise.resolve();
        order.push("second");
      });
      throw primary;
    })).rejects.toBe(primary);

    expect(order).toEqual(["second", "first"]);
  });

  it("retains a falsy primary and every rollback failure in execution order", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const firstCleanup = new Error("first cleanup failed");
    const secondCleanup = new Error("second cleanup failed");
    const order: string[] = [];

    const caught = await updateProjectFile(projectPath, (_project, transaction) => {
      transaction.onRollback(() => {
        order.push("first");
        throw firstCleanup;
      });
      transaction.onRollback(() => {
        order.push("second");
        throw secondCleanup;
      });
      throw undefined;
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([
      undefined,
      secondCleanup,
      firstCleanup,
    ]);
    expect((caught as Error).message).toMatch(/second cleanup failed.*first cleanup failed/);
    expect(order).toEqual(["second", "first"]);
  });

  it("never runs registered rollback after a successful update", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    let rollbackCalls = 0;

    const result = await updateProjectFile(projectPath, (project, transaction) => {
      transaction.onRollback(() => { rollbackCalls += 1; });
      return {
        project: { ...project, meta: { ...project.meta, name: "Successful update" } },
        value: "success",
      };
    });

    expect(result.value).toBe("success");
    expect(rollbackCalls).toBe(0);
    expect((await loadProjectFile(projectPath)).meta.name).toBe("Successful update");
  });

  it("runs commit cleanup only after the updated project is durable", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const observedNames: string[] = [];

    const result = await updateProjectFile(projectPath, (project, transaction) => {
      transaction.onCommit(async () => {
        observedNames.push((await loadProjectFile(projectPath)).meta.name);
      });
      return {
        project: { ...project, meta: { ...project.meta, name: "Committed update" } },
        value: "success",
      };
    });

    expect(result.value).toBe("success");
    expect(observedNames).toEqual(["Committed update"]);
  });

  it("reports every post-commit cleanup failure without rolling back the durable project", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const first = new Error("first commit cleanup failed");
    const second = new Error("second commit cleanup failed");
    const rollback = vi.fn();

    const caught = await updateProjectFile(projectPath, (project, transaction) => {
      transaction.onRollback(rollback);
      transaction.onCommit(() => { throw first; });
      transaction.onCommit(() => { throw second; });
      return {
        project: { ...project, meta: { ...project.meta, name: "Durable despite cleanup" } },
        value: undefined,
      };
    }).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(AggregateError);
    expect((caught as AggregateError).errors).toEqual([first, second]);
    expect((caught as Error).message).toMatch(
      /committed.*cleanup failed.*first commit cleanup failed.*second commit cleanup failed/i,
    );
    expect(rollback).not.toHaveBeenCalled();
    expect((await loadProjectFile(projectPath)).meta.name).toBe("Durable despite cleanup");
  });

  it("treats the identical project object as a no-op without rewriting exact bytes", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const exactBytes = `${JSON.stringify(sampleProject())}  \n`;
    await writeFile(projectPath, exactBytes, "utf8");
    const before = await loadProjectSnapshot(projectPath);
    let updaterProject: Project | undefined;
    let writerCalled = false;

    const result = await updateProjectFile(projectPath, (project) => {
      updaterProject = project;
      return { project, value: "no-op" };
    }, {}, {
      beforeDestinationRevalidation: async () => {
        writerCalled = true;
        throw new Error("writer must not run for identity no-op");
      },
    } as ProjectFileDependencies);

    expect(writerCalled).toBe(false);
    expect(result.project).toBe(updaterProject);
    expect(result.revision).toBe(before.revision);
    expect(result.value).toBe("no-op");
    expect(await readFile(projectPath, "utf8")).toBe(exactBytes);
  });
});
