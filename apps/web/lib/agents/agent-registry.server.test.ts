// SPDX-License-Identifier: Apache-2.0
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { CommandFileSystem } from "./agent-command.server.js";
import { detectAgent, listAgentStatuses, type AgentRegistryOptions } from "./agent-registry.server.js";
import { AGENT_DEFINITIONS } from "./agents.server.js";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn(actual.spawn) };
});
const { spawn: actualSpawn } = await vi.importActual<typeof import("node:child_process")>("node:child_process");

const claude = AGENT_DEFINITIONS.find(({ id }) => id === "claude-code")!;
const codex = AGENT_DEFINITIONS.find(({ id }) => id === "codex")!;

describe("agent detection per platform", () => {
  let emptyPath: string;
  const env = (): NodeJS.ProcessEnv => ({ NODE_ENV: "test", PATH: emptyPath });

  beforeEach(async () => {
    emptyPath = await mkdtemp(join(tmpdir(), "agent-registry-"));
    vi.mocked(spawn).mockClear();
  });

  afterEach(async () => {
    await rm(emptyPath, { recursive: true, force: true });
  });

  it("reports Claude Code as unsupported on Windows, with the reason, without starting it", async () => {
    const status = await detectAgent(claude, { env: env(), codexAuthStore: null, platform: "win32" });

    expect(status).toMatchObject({ id: "claude-code", installed: null, version: null, state: "unsupported-platform" });
    expect(status.platformReason).toMatch(/sandbox does not run on native Windows/);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("probes the CLI on other platforms, where a missing binary reads as not installed", async () => {
    const status = await detectAgent(claude, { env: env(), codexAuthStore: null, platform: "linux" });

    expect(status).toMatchObject({ installed: false, state: "not-installed", platformReason: null });
    expect(spawn).toHaveBeenCalled();
  });

  it("probes Codex on Windows, gates only Claude Code, and does not share cached statuses across platforms", async () => {
    const options = { env: env(), codexAuthStore: null };
    const states = async (platform: NodeJS.Platform) =>
      (await listAgentStatuses({ ...options, platform })).map(({ id, state }) => [id, state]);

    expect(await states("linux")).toEqual([
      ["claude-code", "not-installed"], ["codex", "not-installed"], ["agy", "no-adapter"], ["gemini-cli", "unavailable"],
    ]);
    vi.mocked(spawn).mockClear();
    expect(await states("win32")).toEqual([
      ["claude-code", "unsupported-platform"], ["codex", "not-installed"],
      ["agy", "no-adapter"], ["gemini-cli", "unavailable"],
    ]);
    // The temp PATH holds no codex launcher, so Windows resolution finds nothing to start.
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("Codex readiness on Windows", () => {
  const NPM = "C:\\Users\\Ann\\AppData\\Roaming\\npm";
  const NODE = "C:\\Program Files\\nodejs\\node.exe";
  const SCRIPT = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;
  const files = new Map<string, string>([
    [`${NPM}\\codex.cmd`, `"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*`],
    [SCRIPT, ""], [NODE, "MZ"],
  ].map(([path, content]): [string, string] => [path!.toLowerCase(), content!]));
  const commandFs: CommandFileSystem = {
    isFile: (path) => files.has(path.toLowerCase()),
    readHead: (path) => files.get(path.toLowerCase()) ?? null,
  };
  const windowsEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", Path: `${NPM};C:\\Program Files\\nodejs`, SystemRoot: "C:\\Windows", OPENAI_API_KEY: "sk-fake" };

  /** A signed-in Codex 0.166.0 behind the npm shim; every probe answers like the real CLI. */
  function answerProbes(viaShim = true): void {
    vi.mocked(spawn).mockImplementation(((command: string, args: readonly string[]) => {
      const child = Object.assign(new EventEmitter(), {
        pid: 7, exitCode: null, signalCode: null, stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true,
      });
      const output = args.includes("--version") ? "codex-cli 0.166.0\n" : "Logged in using ChatGPT\n";
      setImmediate(() => {
        child.stdout.end(output);
        child.emit("close", 0);
      });
      if (viaShim) {
        expect(command).toBe(NODE);
        expect(args[0]).toBe(SCRIPT);
      }
      return child;
    }) as unknown as typeof spawn);
  }

  beforeEach(() => {
    vi.mocked(spawn).mockReset();
    answerProbes();
  });

  afterEach(() => {
    vi.mocked(spawn).mockReset();
    vi.mocked(spawn).mockImplementation(actualSpawn);
  });

  const detect = (codexSandboxCheck: AgentRegistryOptions["codexSandboxCheck"], platform: NodeJS.Platform = "win32") =>
    detectAgent(codex, { env: windowsEnv, codexAuthStore: "file", platform, commandFs, codexSandboxCheck });

  it("is ready only after its pinned sandbox passes the check", async () => {
    const check = vi.fn<NonNullable<AgentRegistryOptions["codexSandboxCheck"]>>(async () => "ok");
    expect(await detect(check)).toMatchObject({ installed: true, version: "0.166.0", state: "ready", platformReason: null });
    expect(check).toHaveBeenCalledWith("codex", expect.objectContaining({
      env: expect.objectContaining({ SCREENSHOT_STUDIO_AGENT: "1" }),
      cacheKey: JSON.stringify(["0.166.0", windowsEnv.Path]),
    }));
    expect(check.mock.calls[0]![1].env).not.toHaveProperty("OPENAI_API_KEY");
  });

  it("reports an unavailable sandbox with its reason, and a failed check as check-failed", async () => {
    const unavailable = await detect(async () => "unavailable");
    expect(unavailable).toMatchObject({ installed: true, version: "0.166.0", state: "sandbox-unavailable", authMode: null });
    expect(unavailable.platformReason).toMatch(/Windows sandbox \(MXC\)/);
    expect(await detect(async () => "check-failed")).toMatchObject({ state: "check-failed", authMode: null });
  });

  it("never runs the sandbox check before the CLI is otherwise ready, or off Windows", async () => {
    const check = vi.fn(async () => "ok" as const);
    vi.mocked(spawn).mockImplementation(((_command: string, args: readonly string[]) => {
      const child = Object.assign(new EventEmitter(), {
        pid: 7, exitCode: null, signalCode: null, stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true,
      });
      setImmediate(() => {
        child.stdout.end(args.includes("--version") ? "codex-cli 0.166.0\n" : "Not logged in\n");
        child.emit("close", args.includes("--version") ? 0 : 1);
      });
      return child;
    }) as unknown as typeof spawn);
    expect(await detect(check)).toMatchObject({ state: "not-signed-in" });
    answerProbes(false);
    expect(await detect(check, "linux")).toMatchObject({ state: "ready" });
    expect(check).not.toHaveBeenCalled();
  });
});
