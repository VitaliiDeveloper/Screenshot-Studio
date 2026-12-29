// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stopAgentRun } from "./agent-run-guard.server.js";
import { comparisonSupported, holdAgentRun } from "./agent-run-test-support.js";
import { cancelAgentRun } from "./agent-session.server.js";
import {
  ACCEPTED,
  CHILD_PROCESS_TIMEOUT_MS,
  collect,
  exists,
  fakeClaude,
  hang,
  processGone,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

describe.skipIf(process.platform === "win32")("agent session cancellation", () => {
  it("allows one run per project and kills the whole process tree on cancel", async () => {
    await fakeClaude(hang());
    const run = await start();

    expect(await rejection(start())).toMatchObject({ status: 409, code: "agent-busy" });
    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(true);

    expect(await collect(run)).toEqual([ACCEPTED, { type: "done", status: "cancelled", summary: null, durationMs: null }]);
    expect(await processGone(join(sandbox.root, "sleep.pid"))).toBe(true);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(false);
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    expect((await collect(await start())).at(-1)).toMatchObject({ status: "completed" });
  }, CHILD_PROCESS_TIMEOUT_MS);

  it.runIf(comparisonSupported())("stops a hanging comparison readiness probe and frees the project", async () => {
    await fakeClaude("exit 1", undefined, hang());
    const pending = start({ mode: "concepts" });
    const pidFile = join(sandbox.root, "sleep.pid");
    await expect.poll(() => exists(pidFile), { timeout: 5_000 }).toBe(true);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(true);

    // A pid recorded inside the Linux namespace is not a host pid.
    if (process.platform === "darwin") expect(await processGone(pidFile)).toBe(true);
    expect(await collect(await pending)).toEqual([{ type: "done", status: "cancelled", summary: null, durationMs: null }]);
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("has nothing to cancel in a folder that no longer exists", async () => {
    expect(await cancelAgentRun(join(sandbox.root, "removed-project"))).toBe(false);
  });

  it("never launches a run cancelled during its readiness check", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`, undefined, "/bin/sleep 1; echo '2.1.296 (Claude Code)'");
    const pending = start();

    await expect.poll(() => cancelAgentRun(sandbox.projectDir), { timeout: 5_000 }).toBe(true);

    expect(await collect(await pending)).toEqual([{ type: "done", status: "cancelled", summary: null, durationMs: null }]);
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    expect(await cancelAgentRun(sandbox.projectDir)).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("stops a run when the event stream is abandoned", async () => {
    await fakeClaude(hang());
    const run = await start();
    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);

    await run.events.cancel();

    expect(await processGone(join(sandbox.root, "sleep.pid"))).toBe(true);
    // The slot frees only once the post-run verdict is in, which is asynchronous.
    await expect.poll(() => cancelAgentRun(sandbox.projectDir), { timeout: 5_000 }).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("times out a run as a typed error and kills it", async () => {
    await fakeClaude(hang());

    const events = await collect(await start({ timeoutMs: 1_000 }));

    expect(events).toEqual([
      { type: "error", code: "timeout", message: expect.any(String), resets: null },
      ACCEPTED,
      { type: "done", status: "failed", summary: null, durationMs: null },
    ]);
    expect(await processGone(join(sandbox.root, "sleep.pid"))).toBe(true);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("does not recreate a project folder removed during the run", async () => {
    await fakeClaude(hang());
    const run = await start();

    await rm(sandbox.projectDir, { recursive: true });
    run.cancel();
    const events = await collect(run);

    expect(events.at(-2)).toMatchObject({ type: "result", status: "rejected", reason: expect.stringMatching(/folder/) });
    expect(events.at(-1)).toMatchObject({ type: "done", status: "failed" });
    expect(await exists(sandbox.projectDir)).toBe(false);
  });

  it("stops a run and waits for its verdict", async () => {
    await fakeClaude(hang());
    const run = await start();
    const events = collect(run);

    expect(await stopAgentRun(join(sandbox.projectDir, "app-store-screenshots.json"))).toBe(true);

    expect(await cancelAgentRun(sandbox.projectDir)).toBe(false);
    expect((await events).at(-1)).toMatchObject({ type: "done", status: "cancelled" });
    expect(await stopAgentRun(join(sandbox.projectDir, "app-store-screenshots.json"))).toBe(true);
  });

  it("reports a run that does not end in time", async () => {
    const release = await holdAgentRun(sandbox.projectDir);
    try {
      expect(await stopAgentRun(join(sandbox.projectDir, "app-store-screenshots.json"), 1)).toBe(false);
    } finally {
      release();
    }
  });
});
