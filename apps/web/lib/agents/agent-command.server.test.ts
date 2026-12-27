// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import {
  AgentCommandError,
  readShimTarget,
  resolveAgentCommand,
  windowsEnvValue,
  type CommandEnv,
  type CommandFileSystem,
} from "./agent-command.server.js";

/** A Windows disk in memory, keyed case-insensitively as NTFS is, so tests run on any host. */
function disk(files: Record<string, string>): CommandFileSystem {
  const entries = new Map(Object.entries(files).map(([path, content]) => [path.toLowerCase(), content]));
  return {
    isFile: (path) => entries.has(path.toLowerCase()),
    readHead: (path, limit) => entries.get(path.toLowerCase())?.slice(0, limit) ?? null,
  };
}

// The shim npm's cmd-shim writes for a bin whose target starts with `#!/usr/bin/env node`.
const NPM_NODE_SHIM = [
  "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
  'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"',
  "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
  'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  "",
].join("\r\n");

// The shim npm writes for a bin without a shebang, such as a native executable.
const NPM_EXE_SHIM = [
  "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0",
  '"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*', "",
].join("\r\n");

// The shim pnpm (@zkochan/cmd-shim) writes in its global bin folder.
const PNPM_SHIM = [
  "@SETLOCAL", "@IF NOT DEFINED NODE_PATH (", '  @SET "NODE_PATH=C:\\pnpm\\global\\5\\node_modules"', ")",
  '@IF EXIST "%~dp0\\node.exe" (', '  "%~dp0\\node.exe"  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
  ") ELSE (", "  @SET PATHEXT=%PATHEXT:;.JS;=;%", '  node  "%~dp0\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js" %*', ")",
].join("\r\n");

const NPM = "C:\\Users\\Ann\\AppData\\Roaming\\npm";
const NODE = "C:\\Program Files\\nodejs\\node.exe";
const CODEX_JS = `${NPM}\\node_modules\\@openai\\codex\\bin\\codex.js`;

const env = (path: string, extra: CommandEnv = {}): CommandEnv => ({ Path: path, PATHEXT: ".COM;.EXE;.BAT;.CMD;.VBS;.JS;.WSF;.PS1", ...extra });
const win = (binary: string, environment: CommandEnv, files: Record<string, string>, args = ["--version"]) =>
  resolveAgentCommand(binary, args, { env: environment, platform: "win32", fs: disk(files) });

function failure(run: () => unknown): AgentCommandError {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentCommandError) return error;
    throw error;
  }
  throw new Error("expected an AgentCommandError");
}

describe("agent command resolution", () => {
  it("keeps the bare binary name off Windows, where the OS resolves it without a shell", () => {
    expect(resolveAgentCommand("codex", ["exec", "-"], { env: { PATH: "/usr/bin" }, platform: "linux", fs: disk({}) }))
      .toEqual({ command: "codex", args: ["exec", "-"] });
    expect(resolveAgentCommand("claude", [], { env: {}, platform: "darwin", fs: disk({}) })).toEqual({ command: "claude", args: [] });
  });

  it("starts a native .exe on PATH by its absolute path", () => {
    const exe = "C:\\Users\\Ann\\.local\\bin\\claude.exe";
    expect(win("claude", env(`C:\\Windows\\System32;C:\\Users\\Ann\\.local\\bin`), { [exe]: "MZ" }))
      .toEqual({ command: exe, args: ["--version"] });
  });

  it("follows an npm shim to node.exe and the CLI script, passing every argument verbatim", () => {
    const args = ["exec", "-c", 'developer_instructions="a & b | c %PATH% ^ \\" \\n"', "-"];
    expect(win("codex", env(`${NPM};C:\\Program Files\\nodejs`), {
      [`${NPM}\\codex.cmd`]: NPM_NODE_SHIM, [`${NPM}\\codex.ps1`]: "& node codex.js $args", [`${NPM}\\codex`]: "#!/bin/sh",
      [CODEX_JS]: "#!/usr/bin/env node\n", [NODE]: "MZ",
    }, args)).toEqual({ command: NODE, args: [CODEX_JS, ...args] });
  });

  it("prefers the node.exe beside a shim, as the shim itself does", () => {
    expect(win("codex", env(`${NPM};C:\\Program Files\\nodejs`), {
      [`${NPM}\\codex.cmd`]: NPM_NODE_SHIM, [CODEX_JS]: "", [`${NPM}\\node.exe`]: "MZ", [NODE]: "MZ",
    })).toEqual({ command: `${NPM}\\node.exe`, args: [CODEX_JS, "--version"] });
  });

  it("follows an npm shim of a native executable straight to that executable", () => {
    const exe = `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
    expect(win("claude", env(NPM), { [`${NPM}\\claude.cmd`]: NPM_EXE_SHIM, [exe]: "MZ" }))
      .toEqual({ command: exe, args: ["--version"] });
  });

  it("follows a pnpm shim, including its parent-relative target", () => {
    const pnpm = "C:\\Users\\Ann\\AppData\\Local\\pnpm";
    const script = `${pnpm}\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js`;
    expect(win("codex", env(`${pnpm};C:\\Program Files\\nodejs`), { [`${pnpm}\\codex.CMD`]: PNPM_SHIM, [script]: "", [NODE]: "MZ" }))
      .toEqual({ command: NODE, args: [script, "--version"] });
  });

  it("never finds a launcher through the working directory or a relative PATH entry", () => {
    const planted = { "codex.exe": "MZ", ".\\codex.exe": "MZ", "bin\\codex.exe": "MZ", "\\tools\\codex.exe": "MZ" };
    const error = failure(() => win("codex", env(";.;bin;\\tools;\"\""), planted));
    expect(error.reason).toBe("missing");
  });

  it("follows PATH order first, then PATHEXT order, and accepts quoted PATH entries", () => {
    const first = "C:\\First Tools";
    const second = "C:\\Second";
    expect(win("codex", env(`"${first}";${second}`), {
      [`${first}\\codex.cmd`]: NPM_EXE_SHIM, [`${first}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`]: "MZ",
      [`${second}\\codex.exe`]: "MZ",
    }).command).toBe(`${first}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`);
    expect(win("codex", env(first, { PATHEXT: ".CMD;.EXE" }), {
      [`${first}\\codex.exe`]: "MZ", [`${first}\\codex.cmd`]: NPM_EXE_SHIM,
      [`${first}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`]: "MZ",
    }).command).toBe(`${first}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`);
  });

  it("never runs a PowerShell, script-host or JS launcher, even when PATHEXT lists it", () => {
    const error = failure(() => win("codex", env(NPM), { [`${NPM}\\codex.ps1`]: "", [`${NPM}\\codex.js`]: "", [`${NPM}\\codex.vbs`]: "" }));
    expect(error.reason).toBe("missing");
  });

  it("refuses a batch file that is not a package-manager shim instead of running it through cmd.exe", () => {
    const shim = `${NPM}\\codex.bat`;
    for (const content of ["@echo off\r\ncodex-real.exe %*", "@echo off\r\nset X=1", '"%dp0%\\%CODEX_HOME%\\codex.exe" %*']) {
      const error = failure(() => win("codex", env(NPM), { [shim]: content, [`${NPM}\\codex-real.exe`]: "MZ" }));
      expect(error.reason).toBe("unsupported-launcher");
    }
  });

  it("refuses a shim whose target is missing, is not node or an executable, or needs a node that is not there", () => {
    expect(failure(() => win("codex", env(NPM), { [`${NPM}\\codex.cmd`]: NPM_NODE_SHIM })).reason).toBe("unsupported-launcher");
    expect(failure(() => win("codex", env(NPM), { [`${NPM}\\codex.cmd`]: NPM_NODE_SHIM, [CODEX_JS]: "" })).message)
      .toMatch(/node\.exe is not on PATH/);
    const shScript = `${NPM}\\node_modules\\tool\\run`;
    const shShim = NPM_NODE_SHIM.replace("@openai\\codex\\bin\\codex.js", "tool\\run");
    expect(failure(() => win("codex", env(`${NPM};C:\\Program Files\\nodejs`), {
      [`${NPM}\\codex.cmd`]: shShim, [shScript]: "#!/bin/sh\n", [NODE]: "MZ",
    })).reason).toBe("unsupported-launcher");
  });

  it("runs an extensionless shim target through node only when its shebang names node", () => {
    const script = `${NPM}\\node_modules\\tool\\run`;
    const shim = NPM_NODE_SHIM.replace("@openai\\codex\\bin\\codex.js", "tool\\run");
    expect(win("codex", env(`${NPM};C:\\Program Files\\nodejs`), {
      [`${NPM}\\codex.cmd`]: shim, [script]: "#!/usr/bin/env node\n", [NODE]: "MZ",
    })).toEqual({ command: NODE, args: [script, "--version"] });
  });

  it("accepts only a bare binary name", () => {
    for (const binary of ["..\\codex", "C:\\tools\\codex", "codex&calc", "codex\"x"]) {
      expect(failure(() => win(binary, env(NPM), {})).reason).toBe("unsupported-launcher");
    }
  });

  it("falls back to the default PATHEXT when the environment has none", () => {
    expect(resolveAgentCommand("codex", [], { env: { PATH: "C:\\bin" }, platform: "win32", fs: disk({ "C:\\bin\\codex.exe": "MZ" }) }))
      .toEqual({ command: "C:\\bin\\codex.exe", args: [] });
  });

  it("reads Windows environment names case-insensitively, preferring the upper-case spelling", () => {
    expect(windowsEnvValue({ Path: "a" }, "PATH")).toBe("a");
    expect(windowsEnvValue({ Path: "a", PATH: "b" }, "PATH")).toBe("b");
    expect(windowsEnvValue({ path: undefined, Path: "c" }, "PATH")).toBe("c");
    expect(windowsEnvValue({}, "PATH")).toBeUndefined();
  });

  it("reads the target of each known shim format", () => {
    expect(readShimTarget(`${NPM}\\codex.cmd`, NPM_NODE_SHIM)).toEqual({ target: CODEX_JS, viaNode: true });
    expect(readShimTarget(`${NPM}\\claude.cmd`, NPM_EXE_SHIM))
      .toEqual({ target: `${NPM}\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`, viaNode: false });
    expect(readShimTarget("C:\\pnpm\\codex.cmd", PNPM_SHIM))
      .toEqual({ target: "C:\\pnpm\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js", viaNode: true });
    expect(readShimTarget("C:\\x\\a.cmd", "@echo off\r\nexit /b 1")).toBeNull();
  });
});
