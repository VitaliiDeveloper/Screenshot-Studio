// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { spawnSync } from "node:child_process";
import { realpath } from "node:fs/promises";
import { supportsComparison } from "./agent-comparison-sandbox.server.js";

export function comparisonSupported(agentId = "claude-code"): boolean {
  if (!supportsComparison(agentId, process.platform)) return false;
  if (process.platform === "darwin") return true;
  const available = spawnSync("/usr/bin/bwrap", ["--unshare-pid", "--ro-bind", "/", "/", "--", "/bin/true"], {
    timeout: 5_000,
  }).status === 0;
  if (!available && process.env.REQUIRE_COMPARISON_SANDBOX === "1") {
    throw new Error("Comparison tests require Bubblewrap with a PID namespace and a read-only root");
  }
  return available;
}

/** Marks an agent run as active on a project folder, as a running editor agent does; returns its release. */
export async function holdAgentRun(projectDir: string): Promise<() => void> {
  const key = Symbol.for("screenshot-studio.agent-runs");
  const serverGlobal = globalThis as typeof globalThis & { [key: symbol]: Map<string, () => void> | undefined };
  const runs = serverGlobal[key] ??= new Map();
  const resolved = await realpath(projectDir);
  runs.set(resolved, () => undefined);
  return () => { runs.delete(resolved); };
}
