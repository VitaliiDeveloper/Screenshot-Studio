// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { attachmentRoot } from "./agent-attachment-store.server.js";
import type { AgentAttachment } from "./agent-attachments.js";
import { AGENT_DEFINITIONS } from "./agents.server.js";
import { cancelAgentRun, pendingAgentOutcome } from "./agent-session.server.js";
import {
  CHILD_PROCESS_TIMEOUT_MS,
  CODEX_SUCCESS_FIXTURE,
  collect,
  exists,
  fakeClaude,
  fakeCodex,
  hang,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

describe.skipIf(process.platform === "win32")("agent session image attachments", () => {
  const PNG: AgentAttachment = { type: "png", bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]) };
  const JPEG: AgentAttachment = { type: "jpeg", bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) };
  const folders = () => readdir(join(attachmentRoot(), String(process.pid))).catch(() => []);

  async function runFolder(): Promise<string> {
    const argv = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    const dir = argv.filter((_, index) => argv[index - 1] === "--add-dir").find((value) => basename(value).startsWith("run-"));
    expect(dir).toBeDefined();
    return dir!;
  }

  it("gives the CLI a private folder outside the project and removes it when Stop ends the run", async () => {
    await fakeClaude(hang());
    const run = await start({ attachments: [PNG, JPEG] });
    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);

    const dir = await runFolder();
    expect((await readdir(dir)).sort()).toEqual(["1.png", "2.jpg"]);
    expect([...await readFile(join(dir, "1.png"))]).toEqual([...PNG.bytes]);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect(relative(await realpath(sandbox.projectDir), dir).startsWith("..")).toBe(true);
    expect((await readdir(sandbox.projectDir)).sort()).toEqual(["AGENTS.md", "app-store-screenshots.json"]);
    expect(await readFile(join(sandbox.root, "argv"), "utf8")).toContain(`${join(dir, "1.png")}\n${join(dir, "2.jpg")}`);

    expect(await cancelAgentRun(sandbox.projectDir)).toBe(true);
    await collect(run);
    await expect.poll(() => exists(dir), { timeout: 5_000 }).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it.each([
    ["accepted", `/bin/cat '${SUCCESS_FIXTURE}'`],
    ["rejected", `printf '{"meta":' > app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`],
    ["failed", "echo boom >&2; exit 1"],
  ])("removes the run folder after a %s run", async (_outcome, scenario) => {
    await fakeClaude(scenario);

    await collect(await start({ attachments: [PNG] }));

    await expect.poll(async () => exists(await runFolder()), { timeout: 5_000 }).toBe(false);
  });

  it("removes the run folder when the run times out or its stream is abandoned", async () => {
    await fakeClaude(hang());
    await collect(await start({ attachments: [PNG], timeoutMs: 1_000 }));
    await expect.poll(async () => exists(await runFolder()), { timeout: 5_000 }).toBe(false);

    await rm(join(sandbox.root, "sleep.pid"));
    const run = await start({ attachments: [JPEG] });
    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);
    const dir = await runFolder();
    await run.events.cancel();
    await expect.poll(() => exists(dir), { timeout: 5_000 }).toBe(false);
    await expect.poll(() => cancelAgentRun(sandbox.projectDir), { timeout: 5_000 }).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("keeps one run's folder apart from another's", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start({ attachments: [PNG] }));
    const first = await runFolder();
    await collect(await start({ attachments: [PNG] }));

    expect(await runFolder()).not.toBe(first);
  });

  it("writes nothing for a request the gate refuses", async () => {
    await fakeClaude(hang());
    const before = await folders();

    expect(await rejection(start({ agentId: "gemini-cli", model: null, attachments: [PNG] }))).toMatchObject({ code: "unavailable" });
    expect(await rejection(start({ model: "no-such-model", attachments: [PNG] }))).toMatchObject({ code: "unknown-model" });
    expect(await folders()).toEqual(before);
    const run = await start({ attachments: [PNG] });
    expect(await rejection(start({ attachments: [PNG] }))).toMatchObject({ code: "agent-busy" });

    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);
    expect((await folders()).length).toBe(before.length + 1);
    await cancelAgentRun(sandbox.projectDir);
    await collect(run);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("does not touch the attachment folder for a text-only run, or for one stopped before launch", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    const before = await folders();

    await collect(await start());
    expect(await folders()).toEqual(before);

    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`, undefined, "/bin/sleep 1; echo '2.1.296 (Claude Code)'");
    await rm(join(sandbox.root, "argv"), { force: true });
    const pending = start({ attachments: [PNG] });
    await expect.poll(() => cancelAgentRun(sandbox.projectDir), { timeout: 5_000 }).toBe(true);
    expect(await collect(await pending)).toEqual([{ type: "done", status: "cancelled", summary: null, durationMs: null }]);
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    expect(await folders()).toEqual(before);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("never launches when Stop lands after the last readiness check, and keeps the pending Undo", async () => {
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start());
    expect(await pendingAgentOutcome(sandbox.projectDir)).not.toBeNull();
    await rm(join(sandbox.root, "argv"));

    // The consent re-check right before the snapshot is the last await a Stop can slip into.
    let checks = 0;
    const consent = {
      isGranted: async () => {
        checks += 1;
        if (checks === 2) await cancelAgentRun(sandbox.projectDir);
        return true;
      },
      grant: async () => undefined,
      revoke: async () => undefined,
    };
    const definitions = AGENT_DEFINITIONS.map((definition) => (
      definition.id === "claude-code" ? { ...definition, policy: { ...definition.policy, level: "at-own-risk" as const } } : definition
    ));
    const before = await folders();

    const events = await collect(await start({ attachments: [PNG], definitions, consent }));

    expect(events).toEqual([{ type: "done", status: "cancelled", summary: null, durationMs: null }]);
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    expect(await folders()).toEqual(before);
    expect(await pendingAgentOutcome(sandbox.projectDir)).not.toBeNull();
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("passes Codex one --image per file", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);

    await collect(await start({
      agentId: "codex",
      model: null,
      attachments: [PNG, JPEG],
      env: { NODE_ENV: "test", PATH: sandbox.binDir, HOME: sandbox.root },
    }));

    const argv = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    const images = argv.filter((_, index) => argv[index - 1] === "--image");
    expect(images.map((file) => basename(file))).toEqual(["1.png", "2.jpg"]);
    expect(argv.at(-2)).toBe("-");
    await expect.poll(() => exists(images[0]!), { timeout: 5_000 }).toBe(false);
  });
});
