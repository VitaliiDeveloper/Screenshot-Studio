// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AgentCommandError, type CommandFileSystem } from "./agent-command.server.js";
import { agentEnv, killProcessTree, runAgentProbe, spawnAgentProcess, taskkillPath } from "./agents.server.js";

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return { ...actual, spawn: vi.fn() };
});

type FakeChild = ChildProcess & EventEmitter;

function fakeChild(pid: number | undefined = 4242): FakeChild {
  const child = new EventEmitter() as FakeChild;
  Object.assign(child, {
    pid,
    exitCode: null,
    signalCode: null,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return child;
}

function disk(files: Record<string, string>): CommandFileSystem {
  const entries = new Map(Object.entries(files).map(([path, content]) => [path.toLowerCase(), content]));
  return {
    isFile: (path) => entries.has(path.toLowerCase()),
    readHead: (path, limit) => entries.get(path.toLowerCase())?.slice(0, limit) ?? null,
  };
}

const NPM = "C:\\Users\\Ann\\AppData\\Roaming\\npm";
const NODE = "C:\\Program Files\\nodejs\\node.exe";
const CODEX_JS = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;
const SHIM = `@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n`;
const WINDOWS_DISK = disk({ [`${NPM}\\codex.cmd`]: SHIM, [CODEX_JS]: "", [NODE]: "MZ" });
const WINDOWS_ENV = agentEnv({
  NODE_ENV: "test", Path: `${NPM};C:\\Program Files\\nodejs`, PATHEXT: ".COM;.EXE;.BAT;.CMD;.PS1", SystemRoot: "C:\\Windows",
  USERPROFILE: "C:\\Users\\Ann", ANTHROPIC_API_KEY: "sk-ant-fake", OPENAI_API_KEY: "sk-fake",
  GOOGLE_PLAY_SERVICE_ACCOUNT_PATH: "C:\\keys\\play.json", NODE_OPTIONS: "--require C:\\evil.js",
});

describe("agent processes on Windows", () => {
  beforeEach(() => {
    vi.mocked(spawn).mockReset();
  });

  it("starts an npm-installed CLI as node.exe and its script, without a shell or a console window", () => {
    const child = fakeChild();
    vi.mocked(spawn).mockReturnValue(child);
    const message = "Make it \"pop\" & | % ^ <>\nsecond line";
    let stdin = "";
    child.stdin!.on("data", (chunk: Buffer) => { stdin += chunk.toString(); });

    expect(spawnAgentProcess("codex", ["exec", "--json", "-"], {
      env: WINDOWS_ENV, cwd: "C:\\Projects\\demo", input: message, platform: "win32", fs: WINDOWS_DISK,
    })).toBe(child);

    expect(spawn).toHaveBeenCalledTimes(1);
    const [command, args, options] = vi.mocked(spawn).mock.calls[0]!;
    expect(command).toBe(NODE);
    expect(args).toEqual([CODEX_JS, "exec", "--json", "-"]);
    expect(options).toMatchObject({ cwd: "C:\\Projects\\demo", env: WINDOWS_ENV, shell: false, detached: false, windowsHide: true });
    // The user's text reaches the CLI on stdin only, never as an argument cmd.exe could re-parse.
    expect(JSON.stringify(args)).not.toContain("pop");
    expect(stdin).toBe(message);
  });

  it("hands Windows agents the allowlisted environment with the agent marker and no secrets", () => {
    expect(WINDOWS_ENV).toMatchObject({
      Path: `${NPM};C:\\Program Files\\nodejs`, PATHEXT: ".COM;.EXE;.BAT;.CMD;.PS1", SystemRoot: "C:\\Windows",
      USERPROFILE: "C:\\Users\\Ann", SCREENSHOT_STUDIO_AGENT: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    });
    for (const secret of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_PLAY_SERVICE_ACCOUNT_PATH", "NODE_OPTIONS"]) {
      expect(WINDOWS_ENV).not.toHaveProperty(secret);
    }
  });

  it("keeps POSIX spawning as it was: the bare name, a detached group, no shell", () => {
    vi.mocked(spawn).mockReturnValue(fakeChild());
    spawnAgentProcess("codex", ["--version"], { env: { NODE_ENV: "test", PATH: "/usr/bin" }, platform: "linux" });
    expect(vi.mocked(spawn).mock.calls[0]).toEqual(["codex", ["--version"], expect.objectContaining({ detached: true, shell: false })]);
  });

  it("reports a CLI missing from PATH as not installed without spawning anything", async () => {
    expect(() => spawnAgentProcess("claude", [], { env: WINDOWS_ENV, platform: "win32", fs: WINDOWS_DISK }))
      .toThrow(AgentCommandError);
    await expect(runAgentProbe("claude", ["--version"], { env: WINDOWS_ENV, platform: "win32", fs: WINDOWS_DISK, timeoutMs: 1_000 }))
      .resolves.toEqual({ kind: "missing" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("reports a launcher it will not run through a shell as a failed check, not as missing", async () => {
    const fs = disk({ [`${NPM}\\codex.bat`]: "@echo off\r\npowershell -File codex.ps1 %*" });
    await expect(runAgentProbe("codex", ["--version"], { env: WINDOWS_ENV, platform: "win32", fs, timeoutMs: 1_000 }))
      .resolves.toEqual({ kind: "failed" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("probes a resolved CLI and reads its answer", async () => {
    const child = fakeChild();
    vi.mocked(spawn).mockReturnValue(child);
    const result = runAgentProbe("codex", ["--version"], { env: WINDOWS_ENV, platform: "win32", fs: WINDOWS_DISK, timeoutMs: 1_000 });
    (child.stdout as PassThrough).write("codex-cli 0.166.0\n");
    setImmediate(() => child.emit("close", 0));
    await expect(result).resolves.toEqual({ kind: "exited", code: 0, stdout: "codex-cli 0.166.0\n", stderr: "" });
  });

  it("kills the whole tree with taskkill by absolute path and resolves only when taskkill is done", async () => {
    const taskkill = fakeChild(99);
    vi.mocked(spawn).mockReturnValue(taskkill);
    let done = false;
    const killed = killProcessTree(fakeChild(4242), "win32").then(() => { done = true; });

    expect(vi.mocked(spawn).mock.calls[0]).toEqual([
      taskkillPath(), ["/pid", "4242", "/T", "/F"], expect.objectContaining({ shell: false, windowsHide: true }),
    ]);
    await Promise.resolve();
    expect(done).toBe(false);
    taskkill.emit("close", 0);
    await killed;
    expect(done).toBe(true);
  });

  it("does not taskkill a child that already exited, whose PID may belong to another process now", async () => {
    const exited = Object.assign(fakeChild(4242), { exitCode: 0 });
    await killProcessTree(exited, "win32");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("falls back to killing the child itself when taskkill cannot start", async () => {
    const taskkill = fakeChild(undefined);
    vi.mocked(spawn).mockReturnValue(taskkill);
    const child = fakeChild(4242);
    const killed = killProcessTree(child, "win32");
    taskkill.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    await killed;
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("locates taskkill under SystemRoot", () => {
    expect(taskkillPath({ NODE_ENV: "test", SystemRoot: "D:\\Win" })).toBe("D:\\Win\\System32\\taskkill.exe");
    expect(taskkillPath({ NODE_ENV: "test" })).toBe("C:\\Windows\\System32\\taskkill.exe");
  });
});
