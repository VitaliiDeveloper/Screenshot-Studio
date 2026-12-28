// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { createAgentConsentStore, sharedAgentConsentStore } from "./agent-consent.server.js";
import { AGENT_DEFINITIONS, type AgentDefinition } from "./agents.server.js";
import {
  beginEditorWrite,
  cancelAgentRun,
  pendingAgentOutcome,
  undoAgentOutcome,
} from "./agent-session.server.js";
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
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
  writeFake,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

describe.skipIf(process.platform === "win32")("agent session admission", () => {
  it("refuses editor writes during a run, and a new run supersedes a pending undo", async () => {
    await fakeClaude(`/bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json; /bin/cat '${SUCCESS_FIXTURE}'`);
    await collect(await start());
    expect(await pendingAgentOutcome(sandbox.projectDir)).not.toBeNull();

    await fakeClaude(hang());
    const run = await start();
    expect(await beginEditorWrite(sandbox.projectDir)).toBeNull();
    expect(await pendingAgentOutcome(sandbox.projectDir)).toBeNull();
    expect(await rejection(undoAgentOutcome(sandbox.projectDir))).toMatchObject({ status: 404, code: "no-outcome" });

    await expect.poll(() => exists(join(sandbox.root, "sleep.pid")), { timeout: 5_000 }).toBe(true);
    await cancelAgentRun(sandbox.projectDir);
    await collect(run);
    const release = await beginEditorWrite(sandbox.projectDir);
    expect(release).not.toBeNull();
    release!();
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("takes its snapshot only after an editor write already in flight has landed", async () => {
    const projectFile = join(sandbox.projectDir, "app-store-screenshots.json");
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    const releaseWrite = (await beginEditorWrite(sandbox.projectDir))!;
    const slotReserved = async () => {
      const probe = await beginEditorWrite(sandbox.projectDir);
      probe?.();
      return probe === null;
    };

    const pending = start();
    await expect.poll(slotReserved, { timeout: 5_000 }).toBe(true);
    // Readiness probes are done well within this; the run must still be waiting for the write.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);

    await writeFile(projectFile, JSON.stringify(CHANGED_PROJECT));
    releaseWrite();
    const events = await collect(await pending);

    // Unchanged by the agent relative to its snapshot, so the snapshot holds the editor's write.
    expect(events.at(-2)).toEqual(ACCEPTED);
    expect(await exists(join(sandbox.root, "argv"))).toBe(true);
    expect(JSON.parse(await readFile(projectFile, "utf8"))).toEqual(CHANGED_PROJECT);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("gives up as project-busy when an editor write does not finish, and frees the slot", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    const releaseWrite = (await beginEditorWrite(sandbox.projectDir))!;

    expect(await rejection(start({ drainTimeoutMs: 100 }))).toMatchObject({ status: 409, code: "project-busy" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);

    releaseWrite();
    expect((await collect(await start())).at(-1)).toMatchObject({ type: "done", status: "completed" });
  }, CHILD_PROCESS_TIMEOUT_MS);

  it("refuses to start when the project cannot be snapshotted", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    await writeFile(join(sandbox.projectDir, "app-store-screenshots.json"), "{");

    expect(await rejection(start())).toMatchObject({ status: 409, code: "project-invalid" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
  });

  it("never runs Codex before the user consents", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);
    const consent = createAgentConsentStore(join(sandbox.root, "data"));

    expect(await rejection(start({ agentId: "codex", model: null, consent })))
      .toMatchObject({ status: 403, code: "consent-required" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
  });

  it("never runs an unavailable agent, even with a stored consent record for it", async () => {
    const marker = join(sandbox.root, "spawned");
    await writeFake("gemini", `echo spawned > '${marker}'`);
    const consent = createAgentConsentStore(join(sandbox.root, "data"));
    const gemini = AGENT_DEFINITIONS.find(({ id }) => id === "gemini-cli")!;
    await mkdir(join(sandbox.root, "data"));
    await writeFile(join(sandbox.root, "data", "agent-consents.json"), JSON.stringify({
      version: 1,
      consents: { "gemini-cli": { policyCheckedAt: gemini.policy.checkedAt, grantedAt: "2026-10-16T00:00:00.000Z" } },
    }));

    expect(await consent.isGranted(gemini)).toBe(true);
    expect(await rejection(start({ agentId: "gemini-cli", model: null, consent })))
      .toMatchObject({ status: 403, code: "unavailable" });
    expect(await exists(marker)).toBe(false);
  });

  describe("at-own-risk agents", () => {
    // The fake `claude` stands in for an at-own-risk agent, so a granted run exercises the real adapter.
    const base = AGENT_DEFINITIONS.find(({ id }) => id === "claude-code")!;
    const risky: AgentDefinition = { ...base, policy: { ...base.policy, level: "at-own-risk" } };
    let consent: ReturnType<typeof createAgentConsentStore>;
    const startRisky = () => start({ definitions: [risky], consent });

    beforeEach(async () => {
      consent = createAgentConsentStore(join(sandbox.root, "data"));
      await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    });

    it("refuses without consent, runs after consent, and refuses again after revoke", async () => {
      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });
      expect(await exists(join(sandbox.root, "argv"))).toBe(false);

      await consent.grant(risky);
      expect((await collect(await startRisky())).at(-1)).toMatchObject({ type: "done", status: "completed" });
      expect(await exists(join(sandbox.root, "argv"))).toBe(true);
      await rm(join(sandbox.root, "argv"));

      await consent.revoke(risky.id);
      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });
      expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    });

    it("honors a revoke that arrives while the readiness probe is still running", async () => {
      await consent.grant(risky);
      // The probe's `--version` is slow, so consent is revoked after the first check and before launch.
      await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`, undefined, "/bin/sleep 0.4; echo '2.1.296 (Claude Code)'");
      const pending = startRisky();
      await new Promise((resolve) => setTimeout(resolve, 150));
      await consent.revoke(risky.id);

      expect(await rejection(pending)).toMatchObject({ status: 403, code: "consent-required" });
      expect(await exists(join(sandbox.root, "argv"))).toBe(false);
      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });
    });

    it("reads consent from the app data root when no store is injected", async () => {
      const originalRoot = process.env.SCREENSHOT_STUDIO_DATA_ROOT;
      process.env.SCREENSHOT_STUDIO_DATA_ROOT = join(sandbox.root, "app-data");
      try {
        const shared = sharedAgentConsentStore();
        expect(await rejection(start({ definitions: [risky] }))).toMatchObject({ status: 403, code: "consent-required" });
        await shared.grant(risky);
        expect((await collect(await start({ definitions: [risky] }))).at(-1)).toMatchObject({ type: "done", status: "completed" });
      } finally {
        if (originalRoot === undefined) delete process.env.SCREENSHOT_STUDIO_DATA_ROOT;
        else process.env.SCREENSHOT_STUDIO_DATA_ROOT = originalRoot;
      }
    });

    it("asks again once the policy was re-verified after the consent", async () => {
      await consent.grant({ ...risky, policy: { ...risky.policy, checkedAt: "2026-09-01" } });

      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });
      expect(await exists(join(sandbox.root, "argv"))).toBe(false);
    });

    it("refuses consent that is unreadable, and consent for another agent", async () => {
      await mkdir(join(sandbox.root, "data"));
      await writeFile(join(sandbox.root, "data", "agent-consents.json"), "{not json");
      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });

      await consent.grant({ ...risky, id: "other" });
      expect(await rejection(startRisky())).toMatchObject({ status: 403, code: "consent-required" });
    });

    it("checks consent before the missing adapter, so a refusal never reveals more than the policy", async () => {
      const adapterless: AgentDefinition = { ...risky, id: "adapterless", binary: "adapterless" };
      expect(await rejection(start({ agentId: "adapterless", model: null, definitions: [adapterless], consent })))
        .toMatchObject({ status: 403, code: "consent-required" });
      await consent.grant(adapterless);
      expect(await rejection(start({ agentId: "adapterless", model: null, definitions: [adapterless], consent })))
        .toMatchObject({ status: 409, code: "no-adapter" });
    });
  });

  it("refuses agents that are not ready, unknown models and efforts, and agents without an adapter", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`, `echo '{"loggedIn":false}'; exit 1`);

    expect(await rejection(start())).toMatchObject({ status: 409, code: "not-signed-in" });
    expect(await rejection(start({ model: "gpt-4" }))).toMatchObject({ status: 400, code: "unknown-model" });
    expect(await rejection(start({ agentId: "codex", model: "gpt-5.5" }))).toMatchObject({ status: 400, code: "unknown-model" });
    expect(await rejection(start({ model: "sonnet" }))).toMatchObject({ status: 400, code: "unknown-model" });
    expect(await rejection(start({ effort: "ultra" }))).toMatchObject({ status: 400, code: "unknown-effort" });
    expect(await rejection(start({ agentId: "codex", model: null, effort: "high" })))
      .toMatchObject({ status: 400, code: "unknown-effort" });
    const adapterless: AgentDefinition = { ...AGENT_DEFINITIONS[0]!, id: "adapterless", binary: "adapterless" };
    expect(await rejection(start({ agentId: "adapterless", model: null, definitions: [adapterless] })))
      .toMatchObject({ status: 409, code: "no-adapter" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
  });
});
