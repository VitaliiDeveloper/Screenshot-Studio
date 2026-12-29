// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import fs from "node:fs";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentCommand } from "./agent-command.server.js";
import { runAgentProbe } from "./agents.server.js";

export function supportsComparison(agentId: string, platform: NodeJS.Platform): boolean {
  if (agentId === "codex") return platform === "linux";
  if (agentId !== "claude-code" || (platform !== "darwin" && platform !== "linux")) return false;
  // Claude refuses --strict-mcp-config under managed MCP. Never retry without the flag.
  const directory = platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";
  try {
    return !fs.lstatSync(directory + "/managed-mcp.json", { throwIfNoEntry: false });
  } catch {
    return false;
  }
}

// For the picker only. Admission still checks the full profile for the current project.
export async function comparisonLauncherAvailable(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Promise<boolean> {
  const launcher = platform === "darwin" ? macSandbox([], []) : {
    command: "/usr/bin/bwrap", args: ["--unshare-pid", "--ro-bind", "/", "/", "--"],
  };
  const result = await runAgentProbe("/usr/bin/true", [], { sandbox: launcher, platform, env, timeoutMs: 2_000 });
  return result.kind === "exited" && result.code === 0;
}

function macSandbox(readOnly: string[], closed: string[]): AgentCommand {
  const args: string[] = [];
  const rules = ["(version 1)", "(allow default)"];
  const ancestors = new Set<string>();
  function protect(path: string, operation: string, filter: string) {
    const name = `PATH_${rules.length}`;
    args.push("-D", `${name}=${path}`);
    rules.push(`(deny ${operation} (${filter} (param "${name}")))`);
  }
  for (const path of [...readOnly, ...closed]) {
    protect(path, closed.includes(path) ? "file-read* file-write*" : "file-write*", "subpath");
    // Keep the protected path bound even if a program tries to move a containing directory.
    for (let parent = dirname(path); parent !== "/"; parent = dirname(parent)) ancestors.add(parent);
  }
  for (const parent of ancestors) protect(parent, "file-write*", "literal");
  return { command: "/usr/bin/sandbox-exec", args: [...args, "-p", rules.join("\n")] };
}

// Only disposable files are opened here. One successful read distinguishes a working sandbox
// from a launcher that did not start or hid the entire workspace.
const CHECK = `
const fs = require("node:fs");
const [sample, hidden] = process.argv.slice(1);
if (fs.readFileSync(sample, "utf8") !== "sample") process.exit(1);
try {
  fs.closeSync(fs.openSync(sample, "r+"));
  process.exit(1);
} catch (error) {
  if (!["EPERM", "EACCES", "EROFS"].includes(error.code)) throw error;
}
try {
  fs.readFileSync(hidden);
  process.exit(1);
} catch (error) {
  if (!["EPERM", "EACCES", "ENOENT"].includes(error.code)) throw error;
}
process.stdout.write("isolated");`;

/** The same OS launcher wraps every CLI invocation, including the readiness checks. */
export async function comparisonSandbox(
  agentId: string,
  projectDir: string,
  keyDirs: readonly string[],
  runDir: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<AgentCommand | null> {
  const hidden = join(runDir, "closed");
  const sample = join(runDir, "sample");
  const closed = [...keyDirs, hidden];
  await mkdir(hidden);
  await Promise.all([writeFile(sample, "sample"), writeFile(join(hidden, "sample"), "hidden")]);
  let sandbox: AgentCommand;
  if (process.platform === "darwin" && agentId === "claude-code") {
    sandbox = macSandbox([projectDir, runDir], closed);
  } else if (process.platform === "linux") {
    const home = env.HOME || homedir();
    const state = await realpath(agentId === "codex"
      ? env.CODEX_HOME || join(home, ".codex")
      : env.CLAUDE_CONFIG_DIR || join(home, ".claude"));
    if (state === "/" || state === projectDir || state.startsWith(projectDir + "/") || projectDir.startsWith(state + "/")) {
      return null;
    }
    const scratch = join(runDir, "tmp");
    await mkdir(scratch);
    sandbox = {
      command: "/usr/bin/bwrap",
      args: [
        "--die-with-parent", "--unshare-pid", "--ro-bind", "/", "/", "--proc", "/proc", "--dev", "/dev",
        "--bind", state, state, "--ro-bind", projectDir, projectDir,
        "--tmpfs", scratch, "--setenv", "TMPDIR", scratch,
        ...closed.flatMap((path) => ["--tmpfs", path, "--remount-ro", path]),
        "--",
      ],
    };
  } else {
    return null;
  }
  const result = await runAgentProbe(process.execPath, ["-e", CHECK, sample, join(hidden, "sample")], {
    sandbox, env, signal, cwd: projectDir, timeoutMs: 5_000,
  });
  return result.kind === "exited" && result.code === 0 && result.stdout === "isolated" ? sandbox : null;
}
