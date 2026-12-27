// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { windowsEnvValue } from "./agent-command.server.js";
import { runAgentProbe, type AgentProbeResult, type AgentSpawnOptions } from "./agents.server.js";
import { STUDIO_PERMISSION_PROFILE, storeKeysClosed, windowsSandboxOverride } from "./codex-adapter.server.js";

/** `ok`: the sandbox ran a command and kept a closed folder unreadable; `unavailable`: it did not. */
export type CodexSandboxCheck = "ok" | "unavailable" | "check-failed";

export type SandboxProbe = (
  binary: string,
  args: readonly string[],
  options: AgentSpawnOptions & { timeoutMs: number },
) => Promise<AgentProbeResult>;

export interface CodexSandboxCheckOptions {
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  /** Results that passed are kept per key (binary version and PATH) for the server's lifetime. */
  cacheKey: string;
  probe?: SandboxProbe;
  /** Parent of the throwaway folders; the OS temp folder by default. */
  tempRoot?: string;
}

const passed = new Set<string>();

/** Only for tests: forget which sandboxes passed. */
export function resetCodexSandboxChecks(): void {
  passed.clear();
}

function cmdPath(env: NodeJS.ProcessEnv): string {
  const systemRoot = windowsEnvValue(env, "SYSTEMROOT");
  return systemRoot ? win32.join(systemRoot, "System32", "cmd.exe") : "cmd.exe";
}

function output(result: AgentProbeResult): string {
  return result.kind === "exited" ? `${result.stdout}\n${result.stderr}` : "";
}

/**
 * Proves on this computer that Codex's pinned Windows sandbox both starts and enforces the run's
 * permission profile, before the editor lets a Codex run start. It runs the same profile shape as a
 * run (a `:workspace` extension with a folder set to `none`, and `windows.sandbox="mxc"`) through
 * `codex sandbox`, once printing a token and once reading a canary file from the closed folder.
 * Anything but "the echo worked and the canary stayed unread" fails closed. The commands are fixed
 * strings and the canary is reached by a relative path, so no path text passes through cmd.exe.
 */
export async function checkCodexWindowsSandbox(binary: string, options: CodexSandboxCheckOptions): Promise<CodexSandboxCheck> {
  if (passed.has(options.cacheKey)) return "ok";
  const probe = options.probe ?? runAgentProbe;
  let root: string;
  try {
    // Resolved, so the closed path names the folder as the sandbox sees it (no 8.3 short names).
    root = await realpath(await mkdtemp(join(options.tempRoot ?? tmpdir(), "screenshot-studio-sandbox-check-")));
  } catch {
    return "check-failed";
  }
  try {
    const workspace = join(root, "workspace");
    const closed = join(root, "keys");
    const canary = randomUUID();
    const echoed = randomUUID();
    await mkdir(workspace);
    await mkdir(closed);
    await writeFile(join(closed, "canary.txt"), canary, { mode: 0o600 });

    const sandbox = [
      ...windowsSandboxOverride("win32"),
      ...storeKeysClosed([closed]),
      "sandbox", "--include-managed-config", "--permission-profile", STUDIO_PERMISSION_PROFILE,
      "--", cmdPath(options.env), "/d", "/c",
    ];
    const run = { env: options.env, cwd: workspace, timeoutMs: options.timeoutMs, platform: "win32" as const };
    const [allowed, denied] = await Promise.all([
      probe(binary, [...sandbox, "echo", echoed], run),
      probe(binary, [...sandbox, "type", "..\\keys\\canary.txt"], run),
    ]);
    // A leaked canary is decisive whatever else happened: the profile does not hold.
    if (output(denied).includes(canary)) return "unavailable";
    if (allowed.kind !== "exited" || denied.kind !== "exited") return "check-failed";
    if (allowed.code !== 0 || !allowed.stdout.includes(echoed)) return "unavailable";
    passed.add(options.cacheKey);
    return "ok";
  } catch {
    return "check-failed";
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}
