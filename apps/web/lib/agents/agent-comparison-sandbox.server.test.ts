// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import fs from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { storeKeyFolder } from "@web/lib/store-key-folder.server.js";
import * as agents from "./agents.server.js";
import { supportsComparison } from "./agent-comparison-sandbox.server.js";
import { comparisonSupported } from "./agent-run-test-support.js";
import {
  CHILD_PROCESS_TIMEOUT_MS,
  CODEX_SUCCESS_FIXTURE,
  collect,
  exists,
  fakeClaude,
  fakeCodex,
  PROJECT,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

const available = comparisonSupported();

describe("comparison isolation", () => {
  it.each([
    ["darwin", "/Library/Application Support/ClaudeCode/managed-mcp.json"],
    ["linux", "/etc/claude-code/managed-mcp.json"],
  ] as const)("requires a known absence of managed MCP for Claude comparisons on %s", (platform, path) => {
    const present = fs.lstatSync(sandbox.projectDir);
    const check = vi.spyOn(fs, "lstatSync");
    try {
      check.mockReturnValueOnce(undefined).mockReturnValueOnce(present).mockImplementationOnce(() => {
        throw new Error("Access denied");
      });
      expect(supportsComparison("claude-code", platform)).toBe(true);
      expect(supportsComparison("claude-code", platform)).toBe(false);
      expect(supportsComparison("claude-code", platform)).toBe(false);
      expect(check).toHaveBeenCalledWith(path, { throwIfNoEntry: false });
      expect(supportsComparison("codex", "linux")).toBe(true);
      expect(check).toHaveBeenCalledTimes(3);
    } finally {
      check.mockRestore();
    }
  });

  it.skipIf(process.platform === "win32")("refuses a stale Compare request before probing Claude under managed MCP", async () => {
    const present = fs.lstatSync(sandbox.projectDir);
    const check = vi.spyOn(fs, "lstatSync").mockReturnValueOnce(present);
    const probe = vi.spyOn(agents, "runAgentProbe");
    try {
      expect(await rejection(start({ mode: "concepts" }))).toMatchObject({ status: 409, code: "comparison-unavailable" });
      expect(check).toHaveBeenCalledWith(expect.stringMatching(/\/managed-mcp\.json$/), { throwIfNoEntry: false });
      expect(probe).not.toHaveBeenCalled();
    } finally {
      probe.mockRestore();
      check.mockRestore();
    }
  });

  it.runIf(available)("protects the project during readiness and after a policy appears mid-run", async () => {
    const project = join(sandbox.projectDir, "app-store-screenshots.json");
    const keys = storeKeyFolder(join(sandbox.root, "app-data"));
    await mkdir(keys, { recursive: true });
    await writeFile(join(keys, "sample"), "inert");
    await fakeClaude(`
      echo '{"permissions":{"deny":["WebFetch"]}}' > "$CLAUDE_CONFIG_DIR/remote-settings.json" || exit 1
      /bin/cat app-store-screenshots.json > /dev/null || exit 1
      if /bin/cat '${keys}/sample' > /dev/null 2>&1; then exit 1; fi
      if /bin/cp '${sandbox.root}/changed.json' app-store-screenshots.json 2>/dev/null; then exit 1; fi
      if /usr/bin/touch sidecar 2>/dev/null; then exit 1; fi
      /bin/cat '${SUCCESS_FIXTURE}'`, undefined, `
      if /usr/bin/touch '${sandbox.projectDir}/probe' 2>/dev/null; then exit 1; fi
      echo '2.1.296 (Claude Code)'`);

    const events = await collect(await start({ mode: "concepts" }));

    expect(events.at(-1)).toMatchObject({ status: "completed" });
    expect(await readFile(project, "utf8")).toBe(JSON.stringify(PROJECT));
    expect(await exists(join(sandbox.projectDir, "probe"))).toBe(false);
    expect(await exists(join(sandbox.projectDir, "sidecar"))).toBe(false);
    const args = (await readFile(join(sandbox.root, "argv"), "utf8")).split("\n");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    expect(JSON.parse(args[args.indexOf("--settings") + 1]!).sandbox).toMatchObject({
      enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false,
    });
    expect((await collect(await start({ mode: "concepts" }))).at(-1)).toMatchObject({ status: "completed" });
  }, CHILD_PROCESS_TIMEOUT_MS);

  it.runIf(available && process.platform === "darwin")("also protects the containing directory and a child in a new process group", async () => {
    const projectDir = join(sandbox.projectDir, 'Project "one"');
    await mkdir(projectDir);
    await writeFile(join(projectDir, "app-store-screenshots.json"), JSON.stringify(PROJECT));
    const childCheck = join(sandbox.root, "child-check.cjs");
    await writeFile(childCheck, `
      const { spawnSync } = require("node:child_process");
      const child = spawnSync("/usr/bin/touch", ["sidecar"], { detached: true, encoding: "utf8" });
      if (child.status !== 1 || !child.stderr.includes("Operation not permitted")) process.exit(1);
    `);
    await fakeClaude(`
      if /usr/bin/touch .. 2>/dev/null; then exit 1; fi
      '${process.execPath}' '${childCheck}' || exit 1
      /bin/cat '${SUCCESS_FIXTURE}'`);

    expect((await collect(await start({ mode: "concepts", projectDir }))).at(-1)).toMatchObject({ status: "completed" });
    expect(await exists(join(projectDir, "sidecar"))).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);

  it.runIf(available)("refuses an inconclusive sandbox check before calling the CLI, then releases the slot", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    const probe = vi.spyOn(agents, "runAgentProbe").mockResolvedValueOnce({ kind: "timeout" });
    try {
      expect(await rejection(start({ mode: "concepts" }))).toMatchObject({ status: 409, code: "comparison-unavailable" });
      expect(probe).toHaveBeenCalledTimes(1);
      expect(probe.mock.calls[0]![0]).toBe(process.execPath);
    } finally {
      probe.mockRestore();
    }
    expect((await collect(await start())).at(-1)).toMatchObject({ status: "completed" });
  }, CHILD_PROCESS_TIMEOUT_MS);

  it.runIf(!available)("refuses a comparison without OS isolation", async () => {
    expect(await rejection(start({ mode: "concepts" }))).toMatchObject({ status: 409, code: "comparison-unavailable" });
  });

  it("uses Codex only inside a working Linux sandbox and never starts an app server", async () => {
    if (process.platform !== "win32") {
      await fakeCodex(`
        if /usr/bin/touch sidecar 2>/dev/null; then exit 1; fi
        /bin/cat '${CODEX_SUCCESS_FIXTURE}'`);
    }
    const pending = start({ agentId: "codex", model: null, mode: "concepts" });
    if (!comparisonSupported("codex")) {
      expect(await rejection(pending)).toMatchObject({ status: 409, code: "comparison-unavailable" });
      expect(await exists(join(sandbox.root, "login-argv"))).toBe(false);
      expect(await exists(join(sandbox.root, "argv"))).toBe(false);
      return;
    }
    expect((await collect(await pending)).at(-1)).toMatchObject({ status: "completed" });
    expect(await readFile(join(sandbox.root, "argv"), "utf8")).toContain("--ignore-user-config");
    expect(await exists(join(sandbox.projectDir, "sidecar"))).toBe(false);
  }, CHILD_PROCESS_TIMEOUT_MS);
});
