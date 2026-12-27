// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { access, lstat, readFile, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ProjectRevisionConflictError,
  projectMutationLockPath,
  type ProjectFileDependencies,
} from "@screenshot-studio/core/storage";
import type { Project } from "@screenshot-studio/core/model";
import { DURABLE_SCENARIO_TIMEOUT_MS, removeTempRoots } from "@screenshot-studio/core/test-support";
import { loadProjectFile, updateProjectFile, writeProjectFile } from "./project-io.js";
import { sampleProject, temporaryDirectory } from "./project-io-test-support.js";

afterEach(removeTempRoots);

describe("project IO", () => {
  it("completes write-failure rollback before a queued mutation enters", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const writeFailure = new Error("project write failed");
    let releaseRollback!: () => void;
    const rollbackMayFinish = new Promise<void>((resolve) => { releaseRollback = resolve; });
    let rollbackEntered!: () => void;
    const rollbackDidEnter = new Promise<void>((resolve) => { rollbackEntered = resolve; });
    const events: string[] = [];

    const first = updateProjectFile(projectPath, (project, transaction) => {
      transaction.onRollback(async () => {
        events.push("rollback-started");
        rollbackEntered();
        await rollbackMayFinish;
        events.push("rollback-finished");
      });
      return {
        project: { ...project, meta: { ...project.meta, name: "Must roll back" } },
        value: "first",
      };
    }, {}, {
      beforeDestinationRevalidation: async () => { throw writeFailure; },
    } as ProjectFileDependencies);
    const firstSettled = first.then(
      () => ({ status: "fulfilled" as const }),
      (error: unknown) => ({ status: "rejected" as const, error }),
    );
    const rollbackState = await Promise.race([
      rollbackDidEnter.then(() => "entered" as const),
      firstSettled.then(() => "first-settled" as const),
    ]);
    expect(rollbackState).toBe("entered");

    let secondEntries = 0;
    const secondUpdater = (project: Project) => {
      events.push("second-entered");
      secondEntries += 1;
      return {
        project: { ...project, meta: { ...project.meta, name: "Queued update" } },
        value: "second",
      };
    };

    await expect(updateProjectFile(
      projectPath,
      secondUpdater,
      { timeoutMs: 0 },
    )).rejects.toThrow(/Timed out.*project mutation lock/i);
    expect(secondEntries).toBe(0);
    expect(events).toEqual(["rollback-started"]);
    releaseRollback();
    await expect(firstSettled).resolves.toEqual({ status: "rejected", error: writeFailure });
    await updateProjectFile(projectPath, secondUpdater, { timeoutMs: 0 });

    expect(secondEntries).toBe(1);
    expect(events).toEqual(["rollback-started", "rollback-finished", "second-entered"]);
    expect((await loadProjectFile(projectPath)).meta.name).toBe("Queued update");
  });

  it("serializes concurrent read-modify-write operations without losing either change", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const aliasPath = join(dir, "project-alias.json");
    await writeProjectFile(projectPath, sampleProject());
    await symlink(projectPath, aliasPath);

    let releaseFirst!: () => void;
    const firstMayFinish = new Promise<void>((resolve) => { releaseFirst = resolve; });
    let firstEntered!: () => void;
    const firstDidEnter = new Promise<void>((resolve) => { firstEntered = resolve; });

    const first = updateProjectFile(projectPath, async (project) => {
      firstEntered();
      await firstMayFinish;
      return {
        project: { ...project, meta: { ...project.meta, name: "First mutation" } },
        value: "first",
      };
    });
    await firstDidEnter;

    let secondEntries = 0;
    const secondUpdater = (project: Project) => {
      secondEntries += 1;
      return {
        project: {
          ...project,
          layouts: project.layouts.map((layout) => layout.id === "default"
            ? {
                ...layout,
                screens: layout.screens.map((screen, index) => index === 0
                  ? { ...screen, background: { type: "solid" as const, color: "#000000" } }
                  : screen),
              }
            : layout),
        },
        value: "second",
      };
    };

    await expect(updateProjectFile(
      aliasPath,
      secondUpdater,
      { timeoutMs: 0 },
    )).rejects.toThrow(/Timed out.*project mutation lock/i);
    expect(secondEntries).toBe(0);

    releaseFirst();
    await first;
    const secondResult = await updateProjectFile(aliasPath, secondUpdater, { timeoutMs: 0 });

    expect(secondEntries).toBe(1);
    expect(secondResult.value).toBe("second");
    expect(secondResult.revision).toMatch(/^[a-f0-9]{64}$/);
    expect((await lstat(aliasPath)).isSymbolicLink()).toBe(true);
    expect(projectMutationLockPath(aliasPath)).toBe(projectMutationLockPath(projectPath));
    await expect(access(projectMutationLockPath(projectPath))).rejects.toMatchObject({ code: "ENOENT" });
    const final = await loadProjectFile(projectPath);
    expect(final.meta.name).toBe("First mutation");
    expect(final.layouts[0]!.screens[0]!.background).toEqual({ type: "solid", color: "#000000" });
  });

  it("preserves every successful queued edit and rolls back failed edits during contention", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    await writeProjectFile(projectPath, sampleProject());
    const initialName = (await loadProjectFile(projectPath)).meta.name;
    const rolledBack: number[] = [];
    const committed: number[] = [];
    const edits = Array.from({ length: 16 }, (_, index) => index);
    const failures = edits.filter((index) => index % 4 === 0);
    const successes = edits.filter((index) => index % 4 !== 0);
    const results = await Promise.allSettled(edits.map((index) => updateProjectFile(
      projectPath,
      (project, transaction) => {
        transaction.onRollback(() => { rolledBack.push(index); });
        transaction.onCommit(() => { committed.push(index); });
        if (failures.includes(index)) throw new Error(`Failed edit ${index}`);
        return {
          project: { ...project, meta: { ...project.meta, name: `${project.meta.name}|${index}` } },
          value: index,
        };
      },
      { timeoutMs: 15_000 },
    )));

    expect(results).toEqual(edits.map((index) => failures.includes(index)
      ? { status: "rejected", reason: new Error(`Failed edit ${index}`) }
      : { status: "fulfilled", value: expect.objectContaining({ value: index }) }));
    expect(rolledBack.sort((first, second) => first - second)).toEqual(failures);
    expect([...committed].sort((first, second) => first - second)).toEqual(successes);
    expect((await loadProjectFile(projectPath)).meta.name).toBe([initialName, ...committed].join("|"));
    await expect(access(projectMutationLockPath(projectPath))).rejects.toMatchObject({ code: "ENOENT" });
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("does not erase an atomic writer that lands after updateProjectFile reads", async () => {
    const dir = await temporaryDirectory();
    const projectPath = join(dir, "app-store-screenshots.json");
    const competitorStage = join(dir, ".uncoordinated-cli.tmp");
    await writeProjectFile(projectPath, sampleProject());
    const cliWinner = sampleProject();
    cliWinner.meta.name = "Uncoordinated CLI winner";
    const cliBytes = `${JSON.stringify(cliWinner, null, 2)}\n`;
    await writeFile(competitorStage, cliBytes);

    await expect(updateProjectFile(projectPath, (current) => ({
      project: { ...current, meta: { ...current.meta, name: "Coordinated loser" } },
      value: undefined,
    }), {}, {
      beforeDestinationRevalidation: async () => {
        await rename(competitorStage, projectPath);
      },
    } as ProjectFileDependencies)).rejects.toBeInstanceOf(ProjectRevisionConflictError);

    expect(await readFile(projectPath, "utf8")).toBe(cliBytes);
  });
});
