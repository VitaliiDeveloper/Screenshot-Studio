// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { isRecord } from "@web/lib/json-guards.js";
import {
  AGENT_DEFINITIONS,
  agentEnv,
  runAgentProbe,
  type AgentChoice,
  type AgentDefinition,
  type AgentPolicy,
  type AgentProbeResult,
} from "./agents.server.js";
import { agentAdapter } from "./agent-adapters.server.js";
import { comparisonLauncherAvailable, supportsComparison } from "./agent-comparison-sandbox.server.js";
import { codexAuthStoreOverride, readCodexAuthStore, type CodexAuthStore } from "./codex-auth-store.server.js";
import { checkCodexWindowsSandbox } from "./codex-windows-sandbox.server.js";
import { windowsEnvValue, type AgentCommand, type CommandFileSystem } from "./agent-command.server.js";

/** Usage limits are not a registry state: only a real run can observe them (VTL-31). */
export type AgentState =
  | "not-installed"
  | "unsupported-version"
  /** A probe timed out, was killed, or could not start, so the version or sign-in is unknown. */
  | "check-failed"
  | "not-signed-in"
  /** Codex is set to keep its sign-in in memory, where no editor run can read it. */
  | "ephemeral-sign-in"
  | "wrong-auth-mode"
  | "unavailable"
  /** Listed with its policy, but the editor has no adapter to run it, so its binary is never probed. */
  | "no-adapter"
  /** The editor cannot start this CLI safely on this operating system, so its binary is never probed. */
  | "unsupported-platform"
  /** The CLI's sandbox, which keeps it out of the store-key folders, failed its check on this computer. */
  | "sandbox-unavailable"
  | "ready";

export type AgentAuthMode = "subscription" | "api-key";

export interface AgentStatus {
  id: string;
  name: string;
  /** `null` when the policy forbids running the agent, so its binary is never probed. */
  installed: boolean | null;
  version: string | null;
  minVersion: string | null;
  state: AgentState;
  authMode: AgentAuthMode | null;
  policy: AgentPolicy;
  /** Whether stored consent covers the current policy; null unless the level is `at-own-risk`. */
  consented: boolean | null;
  models: AgentChoice[];
  efforts: AgentChoice[];
  defaultEffort: string | null;
  setupUrl: string | null;
  signInCommand: string | null;
  /** Why the agent cannot run on this OS or computer; set for `unsupported-platform` and `sandbox-unavailable`. */
  platformReason: string | null;
  canCompare: boolean;
}

export interface AgentRegistryOptions {
  sandbox?: AgentCommand;
  signal?: AbortSignal;
  /** Source environment; it is always reduced by `agentEnv` before a probe runs. */
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** The store a Codex run will use; read from the probe environment when omitted. */
  codexAuthStore?: CodexAuthStore | null;
  platform?: NodeJS.Platform;
  /** Replaces the Codex Windows sandbox check; tests use it. */
  codexSandboxCheck?: typeof checkCodexWindowsSandbox;
  /** File access for Windows command resolution; tests model a Windows disk with it. */
  commandFs?: CommandFileSystem;
}

const DEFAULT_PROBE_TIMEOUT_MS = 5_000;
// Starting a Windows sandbox takes longer than printing a version.
const SANDBOX_CHECK_TIMEOUT_MS = 15_000;
const CODEX_SANDBOX_UNAVAILABLE =
  "Codex runs from the editor only inside its Windows sandbox (MXC), which keeps it out of your store upload keys, and that sandbox did not start or did not hold on this computer. It needs Windows 11 24H2 (build 26100.9278) or 25H2 (build 26200.9278) or later, and an organization policy that allows it.";
const STATUS_TTL_MS = 5_000;

type AuthReading = Pick<AgentStatus, "state" | "authMode">;

const READY: AuthReading = { state: "ready", authMode: "subscription" };
const WRONG_AUTH_MODE: AuthReading = { state: "wrong-auth-mode", authMode: "api-key" };
const NOT_SIGNED_IN: AuthReading = { state: "not-signed-in", authMode: null };
const EPHEMERAL_SIGN_IN: AuthReading = { state: "ephemeral-sign-in", authMode: null };
const CHECK_FAILED: AuthReading = { state: "check-failed", authMode: null };

type ExitedProbe = Extract<AgentProbeResult, { kind: "exited" }>;

export function parseVersion(output: string): string | null {
  return /\d+\.\d+\.\d+/.exec(output)?.[0] ?? null;
}

export function compareVersions(left: string, right: string): number {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function isSupportedVersion(version: string, definition: AgentDefinition): boolean {
  return definition.minVersion === undefined || compareVersions(version, definition.minVersion) >= 0;
}

function optionFlags(line: string): string[] {
  return /^\s*(-\S*(?:,\s*-\S*)*)/.exec(line)?.[1]?.split(/,\s*/) ?? [];
}

/**
 * True while `--help` still lists `flag` as an opt-in option: present, without a `--no-` negation,
 * and not described as a default. Wording is heuristic; a missed flip still cannot bill an API key
 * because the agent env carries none, so such a run fails to authenticate instead.
 */
export function isOptInFlag(help: string, flag: string): boolean {
  const lines = help.split("\n");
  const start = lines.findIndex((line) => optionFlags(line).includes(flag));
  const negated = flag.replace(/^--/, "--no-");
  if (start < 0 || lines.some((line) => optionFlags(line).includes(negated))) return false;
  const next = lines.findIndex((line, index) => index > start && optionFlags(line).length > 0);
  const description = lines.slice(start, next < 0 ? undefined : next).join(" ");
  return !/\(default\b|\bdefault (?:for|in|with|when) (?:-p\b|--print|print|non-interactive|headless)/i
    .test(description);
}

// Reads only `loggedIn` and `authMethod`; the JSON also carries email and orgId, which must never leave.
function readClaudeAuth(result: ExitedProbe): AuthReading {
  let status: unknown;
  try {
    status = JSON.parse(result.stdout);
  } catch {
    return NOT_SIGNED_IN;
  }
  if (result.code !== 0 || !isRecord(status) || status.loggedIn !== true) return NOT_SIGNED_IN;
  return status.authMethod === "claude.ai" ? READY : WRONG_AUTH_MODE;
}

// The API-key status line includes a masked key, so only the matched mode is returned.
function readCodexAuth(result: ExitedProbe): AuthReading {
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.code !== 0 || /not logged in/i.test(output)) return NOT_SIGNED_IN;
  return /logged in using chatgpt/i.test(output) ? READY : WRONG_AUTH_MODE;
}

/** `result` is null when there was no auth status to ask for. */
function readAuth(definition: AgentDefinition, result: AgentProbeResult | null): AuthReading {
  if (result === null) return definition.id === "codex" ? EPHEMERAL_SIGN_IN : NOT_SIGNED_IN;
  if (result.kind !== "exited") return CHECK_FAILED;
  if (definition.id === "claude-code") return readClaudeAuth(result);
  if (definition.id === "codex") return readCodexAuth(result);
  return NOT_SIGNED_IN;
}

// Codex probes sign-in from the store its runs use; an `ephemeral` store has nothing to share.
async function authProbeArgs(
  definition: AgentDefinition,
  env: NodeJS.ProcessEnv,
  options: AgentRegistryOptions,
): Promise<string[] | null> {
  if (definition.authStatusArgs === undefined) return null;
  if (definition.id !== "codex") return [...definition.authStatusArgs];
  const store = options.codexAuthStore === undefined ? await readCodexAuthStore(env) : options.codexAuthStore;
  return store === null ? null : [...definition.authStatusArgs, ...codexAuthStoreOverride(store)];
}

/** Detects one agent; every probe failure fails closed to a non-ready state instead of throwing. */
export async function detectAgent(
  definition: AgentDefinition,
  options: AgentRegistryOptions = {},
): Promise<AgentStatus> {
  const status: AgentStatus = {
    id: definition.id,
    name: definition.name,
    installed: null,
    version: null,
    minVersion: definition.minVersion ?? null,
    state: "unavailable",
    authMode: null,
    policy: definition.policy,
    consented: null,
    models: [...definition.models],
    efforts: [...definition.efforts],
    defaultEffort: definition.defaultEffort ?? null,
    setupUrl: definition.setupUrl ?? null,
    signInCommand: definition.signInCommand ?? null,
    platformReason: null,
    canCompare: false,
  };
  if (definition.policy.level === "unavailable") return status;
  if (!agentAdapter(definition.id)) return { ...status, state: "no-adapter" };
  const platform = options.platform ?? process.platform;
  const platformReason = definition.unsupportedPlatforms?.[platform];
  if (platformReason !== undefined) return { ...status, state: "unsupported-platform", platformReason };

  const probe = {
    sandbox: options.sandbox, signal: options.signal,
    env: agentEnv(options.env), timeoutMs: options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS, platform, fs: options.commandFs,
  };
  const versionResult = await runAgentProbe(definition.binary, ["--version"], probe);
  if (versionResult.kind === "missing") return { ...status, installed: false, state: "not-installed" };

  if (versionResult.kind !== "exited") return { ...status, installed: true, ...CHECK_FAILED };

  const version = versionResult.code === 0 ? parseVersion(versionResult.stdout) : null;
  const unsupported: AgentStatus = { ...status, installed: true, version, state: "unsupported-version" };
  if (version === null || !isSupportedVersion(version, definition)) return unsupported;

  const { optInFlag } = definition;
  const authArgs = await authProbeArgs(definition, probe.env, options);
  const [help, authResult] = await Promise.all([
    optInFlag === undefined ? null : runAgentProbe(definition.binary, ["--help"], probe),
    authArgs === null ? null : runAgentProbe(definition.binary, authArgs, probe),
  ]);
  if (optInFlag !== undefined && help !== null) {
    if (help.kind !== "exited") return { ...status, installed: true, version, ...CHECK_FAILED };
    if (help.code !== 0 || !isOptInFlag(help.stdout, optInFlag)) return unsupported;
  }
  const auth = readAuth(definition, authResult);
  if (auth.state !== "ready" || platform !== "win32" || definition.id !== "codex") {
    return { ...status, installed: true, version, ...auth };
  }
  // Checked last and only once the CLI is otherwise ready: it starts the sandbox twice.
  const check = options.codexSandboxCheck ?? checkCodexWindowsSandbox;
  const sandbox = await check(definition.binary, {
    env: probe.env,
    timeoutMs: options.timeoutMs ?? SANDBOX_CHECK_TIMEOUT_MS,
    cacheKey: JSON.stringify([version, windowsEnvValue(probe.env, "PATH") ?? ""]),
  });
  if (sandbox === "check-failed") return { ...status, installed: true, version, ...CHECK_FAILED };
  if (sandbox === "unavailable") {
    return { ...status, installed: true, version, state: "sandbox-unavailable", platformReason: CODEX_SANDBOX_UNAVAILABLE };
  }
  return { ...status, installed: true, version, ...auth };
}

let statusCache: { key: string; promise: Promise<AgentStatus[]>; expiresAt: number } | undefined;

/**
 * Concurrent and repeated reads within a few seconds share one round of probes, so a polling
 * client cannot respawn the CLIs on every request. A round with a failed check is shared only while
 * it runs, so "Check again" probes anew. Runs re-check with `detectAgent` directly.
 */
export function listAgentStatuses(options: AgentRegistryOptions = {}): Promise<AgentStatus[]> {
  const key = JSON.stringify([
    agentEnv(options.env), options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS, options.platform ?? process.platform,
  ]);
  if (statusCache?.key === key && Date.now() < statusCache.expiresAt) return statusCache.promise;
  const entry = {
    key,
    promise: Promise.all(AGENT_DEFINITIONS.map((definition) => detectAgent(definition, options))).then(async (statuses) => {
      const platform = options.platform ?? process.platform;
      const candidates = statuses.filter(({ id, state }) => state === "ready" && supportsComparison(id, platform));
      if (candidates.length && await comparisonLauncherAvailable(platform, agentEnv(options.env))) {
        for (const agent of candidates) agent.canCompare = true;
      }
      return statuses;
    }),
    expiresAt: Number.POSITIVE_INFINITY,
  };
  const expire = (statuses: AgentStatus[] = []) => {
    entry.expiresAt = statuses.some(({ state }) => state === "check-failed") ? 0 : Date.now() + STATUS_TTL_MS;
  };
  entry.promise.then(expire, () => expire());
  statusCache = entry;
  return entry.promise;
}
