// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseProject } from "@screenshot-studio/core/model";
import { projectRevision } from "@screenshot-studio/core/storage";
import {
  cancelAgentRun,
  keepAgentOutcome,
  pendingAgentOutcome,
  undoAgentOutcome,
  type AgentEvent,
} from "./agent-session.server.js";
import { comparisonSupported } from "./agent-run-test-support.js";
import {
  ACCEPTED,
  CHANGED_PROJECT,
  CHILD_PROCESS_TIMEOUT_MS,
  CODEX_SUCCESS_FIXTURE,
  collect,
  exists,
  fakeClaude,
  fakeCodex,
  hang,
  NO_OTHER_FILES,
  PROJECT,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

describe.skipIf(process.platform === "win32")("agent session outcomes", () => {
  it("rolls an invalid project back to the pre-run snapshot and rejects the result", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeClaude(`printf '{"meta":' > app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);

    const events = await collect(await start());

    expect(events.slice(-2)).toEqual([
      {
        type: "result", status: "rejected", reason: expect.stringMatching(/JSON|token|parse/i),
        changed: false, changedScreens: [], revision: projectRevision(await readFile(projectFile)), otherFiles: NO_OTHER_FILES,
      },
      { type: "done", status: "failed", summary: expect.any(String), durationMs: 100000 },
    ]);
    // The snapshot is restored as a normalized document (defaults applied), like any CLI write.
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
  });

  it("restores a project file the agent deleted", async () => {
    await fakeClaude(`/bin/rm app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);

    const events = await collect(await start());

    expect(events.at(-2)).toMatchObject({ type: "result", status: "rejected", reason: expect.stringMatching(/removed/) });
    expect(events.at(-1)).toMatchObject({ type: "done", status: "failed" });
    expect(JSON.parse(await readFile(join(sandbox.projectDir, "app-store-screenshots.json"), "utf8"))).toEqual(parseProject(PROJECT));
  });

  it.each(["edit", "illustrate"] as const)("reports files outside the project and leaves them on Undo for %s", async (mode) => {
    await mkdir(join(sandbox.projectDir, "themes"));
    await mkdir(join(sandbox.projectDir, "templates"));
    await writeFile(join(sandbox.projectDir, "themes", "brand.json"), "{}");
    await writeFile(join(sandbox.projectDir, "templates", "old.json"), "{}");
    await fakeCodex([
      `echo '# Rewritten' >> AGENTS.md`,
      `printf '{"id":"brand"}' > themes/brand.json`,
      "/bin/rm templates/old.json",
      "/bin/mkdir -p assets/imported && echo png > assets/imported/new.png",
      // A killed CLI's temp file and stale lock, and Finder's metadata, are not the agent's changes.
      // The lock is backdated past its stale window, or the verdict would wait for it.
      "echo tmp > .app-store-screenshots.json.abc123.tmp",
      "/bin/mkdir .app-store-screenshots.json.screenshot-studio.lock",
      "/usr/bin/touch -t 200001010000 .app-store-screenshots.json.screenshot-studio.lock",
      "echo finder > .DS_Store",
      `/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json`,
      `/bin/cat '${CODEX_SUCCESS_FIXTURE}'`,
    ].join("; "));

    const events = await collect(await start({ agentId: "codex", model: null, mode }));

    const otherFiles = {
      files: [
        { path: "AGENTS.md", change: "modified" },
        { path: "assets/imported/new.png", change: "added" },
        { path: "templates/old.json", change: "removed" },
        { path: "themes/brand.json", change: "modified" },
      ],
      count: 4,
    };
    expect(events.at(-2)).toEqual({ ...ACCEPTED, changed: true, otherFiles });
    expect(await pendingAgentOutcome(sandbox.projectDir)).toMatchObject({ otherFiles });
    await undoAgentOutcome(sandbox.projectDir);
    expect(JSON.parse(await readFile(join(sandbox.projectDir, "app-store-screenshots.json"), "utf8"))).toEqual(parseProject(PROJECT));
    expect(await readFile(join(sandbox.projectDir, "AGENTS.md"), "utf8")).toContain("# Rewritten");
    expect(await exists(join(sandbox.projectDir, "assets", "imported", "new.png"))).toBe(true);
  });

  it("reports other files when the project file is unchanged, without following links or listing them all", async () => {
    await fakeClaude([
      "/bin/ln -s / linked",
      "/bin/mkdir many && for i in $(/usr/bin/seq 1 60); do echo x > many/$i.txt; done",
      `/bin/cat '${SUCCESS_FIXTURE}'`,
    ].join("; "));

    const result = (await collect(await start())).at(-2);

    expect(result).toMatchObject({ type: "result", status: "accepted", changed: false });
    const { otherFiles } = result as Extract<AgentEvent, { type: "result" }>;
    expect(otherFiles?.count).toBe(61);
    expect(otherFiles?.files).toHaveLength(50);
    expect(otherFiles?.files.find(({ path }) => path === "linked")).toEqual({ path: "linked", change: "added" });
    expect(otherFiles?.files.every(({ path }) => !path.startsWith("linked/"))).toBe(true);
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
  });

  // Thousands of files take seconds to create on some file systems.
  it("reports a folder too large to compare instead of a partial list", { timeout: 30_000 }, async () => {
    await mkdir(join(sandbox.projectDir, "bulk"));
    // Batched, so the test never hits the open-file limit.
    for (let batch = 0; batch < 5_000; batch += 200) {
      await Promise.all(Array.from({ length: 200 }, (_, index) => writeFile(join(sandbox.projectDir, "bulk", `${batch + index}`), "")));
    }
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);

    expect((await collect(await start())).at(-2)).toMatchObject({ type: "result", status: "accepted", otherFiles: null });
  });

  it("keeps a pending outcome for an accepted change until it is kept or undone", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);

    const events = await collect(await start());
    expect(events.at(-2)).toEqual({ ...ACCEPTED, changed: true, changedScreens: [] });
    const outcome = await pendingAgentOutcome(sandbox.projectDir);
    expect(outcome).toMatchObject({ revision: (events.at(-2) as { revision: string }).revision, changedScreens: [] });

    expect(await undoAgentOutcome(sandbox.projectDir)).toEqual(outcome);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
    expect(await rejection(undoAgentOutcome(sandbox.projectDir))).toMatchObject({ status: 404, code: "no-outcome" });

    await collect(await start());
    expect(await keepAgentOutcome(sandbox.projectDir)).toBe(true);
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(CHANGED_PROJECT);
    expect(await keepAgentOutcome(sandbox.projectDir)).toBe(false);
  });

  it("leaves an image the run imported on disk when the run is undone or stopped", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    const imported = join(sandbox.projectDir, "assets", "imported", "1.png");
    const importAndChange = `/bin/mkdir -p assets/imported; echo png > assets/imported/1.png; /bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json`;

    await fakeClaude(`${importAndChange}; /bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start());
    await undoAgentOutcome(sandbox.projectDir);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
    expect(await exists(imported)).toBe(true);

    await rm(imported);
    await fakeClaude(`${importAndChange}; ${hang()}`);
    const run = await start();
    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(true);
    await collect(run);
    // The editor's Stop is a cancel followed by Undo run.
    await undoAgentOutcome(sandbox.projectDir);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
    expect(await exists(imported)).toBe(true);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("names the changed screens and refuses undo once the editor wrote past the run", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    const renamed = { ...PROJECT, layouts: [{ ...PROJECT.layouts[0], screens: [{ ...PROJECT.layouts[0]!.screens[0], name: "Hero DE" }] }] };
    await writeFile(join(sandbox.root, "changed.json"), JSON.stringify(renamed));
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);

    const events = await collect(await start());
    expect(events.at(-2)).toMatchObject({ status: "accepted", changed: true, changedScreens: ["hero"] });

    await writeFile(projectFile, JSON.stringify(CHANGED_PROJECT));
    expect(await rejection(undoAgentOutcome(sandbox.projectDir))).toMatchObject({ status: 409, code: "project-changed" });
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(CHANGED_PROJECT);
  });

  it("rolls back a critic run that changed the project and keeps the reviewed run's undo", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start());
    const outcome = await pendingAgentOutcome(sandbox.projectDir);
    expect(outcome).not.toBeNull();

    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    const unchanged = await collect(await start({ mode: "critic" }));
    expect(unchanged.at(-2)).toEqual(ACCEPTED);
    expect(await pendingAgentOutcome(sandbox.projectDir)).toEqual(outcome);

    await writeFile(join(sandbox.root, "critic.json"), JSON.stringify({ ...CHANGED_PROJECT, meta: { ...CHANGED_PROJECT.meta, name: "Critic" } }));
    await fakeClaude(`/bin/cp '${sandbox.root}/critic.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);
    const changed = await collect(await start({ mode: "critic" }));
    expect(changed.at(-2)).toMatchObject({ type: "result", status: "rejected", changed: false, reason: expect.stringContaining("read-only") });
    expect(changed.at(-1)).toMatchObject({ type: "done", status: "failed" });
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(CHANGED_PROJECT));
    const kept = await pendingAgentOutcome(sandbox.projectDir);
    expect(kept).toEqual({ ...outcome, revision: (changed.at(-2) as { revision: string }).revision });

    expect(await undoAgentOutcome(sandbox.projectDir)).toEqual(kept);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(parseProject(PROJECT));
  });

  it.runIf(comparisonSupported()).each([
    ["an edit", JSON.stringify({ ...CHANGED_PROJECT, meta: { ...CHANGED_PROJECT.meta, name: "Terminal edit" } })],
    ["a half-written file", '{"meta":'],
    ["a removed file", null],
  ])("keeps %s made by someone else during a concepts run", async (_case, written) => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start());
    const outcome = await pendingAgentOutcome(sandbox.projectDir);

    await fakeClaude(`while [ ! -f '${sandbox.root}/go' ]; do /bin/sleep 0.1; done; /bin/cat '${SUCCESS_FIXTURE}'`);
    const run = collect(await start({ mode: "concepts" }));
    await (written === null ? rm(projectFile) : writeFile(projectFile, written));
    await writeFile(join(sandbox.root, "go"), "");

    expect((await run).at(-2)).toEqual({ ...ACCEPTED, otherFiles: expect.anything() });
    expect((await run).at(-1)).toMatchObject({ type: "done", status: "completed" });
    expect(await readFile(projectFile, "utf8").catch(() => null)).toBe(written);
    expect(await pendingAgentOutcome(sandbox.projectDir)).toEqual(outcome);
  });
});
