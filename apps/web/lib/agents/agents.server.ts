// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { spawn, type ChildProcess } from "node:child_process";
import { win32 } from "node:path";
import { errorCode } from "@screenshot-studio/core/storage";
import { AgentCommandError, resolveAgentCommand, windowsEnvValue, type AgentCommand, type CommandFileSystem } from "./agent-command.server.js";

/** VTL-51 policy levels: `at-own-risk` needs stored consent, `unavailable` never runs. */
export type AgentPolicyLevel = "supported" | "at-own-risk" | "unavailable";

export interface AgentPolicy {
  level: AgentPolicyLevel;
  reason: string;
  consequences: string;
  sourceUrl: string;
  /** ISO date on which the policy was last verified against `sourceUrl`. */
  checkedAt: string;
}

/** A value a CLI flag accepts, with the sentence-case label the pickers show. */
export interface AgentChoice {
  id: string;
  label: string;
}

export interface AgentDefinition {
  id: string;
  name: string;
  binary: string;
  /** Lowest verified version; detection reports `unsupported-version` below it. */
  minVersion?: string;
  /**
   * A flag that `--help` must still list as opt-in. Claude Code docs announce that a future release
   * makes `-p` default to `--bare`, which ignores the subscription; detection reports
   * `unsupported-version` once help shows the flag as a default, adds `--no-bare`, or drops it.
   */
  optInFlag?: string;
  /** Arguments of the CLI's own auth-status command; it never reads credential files itself. */
  authStatusArgs?: readonly string[];
  /** Exact model IDs for `--model`, the default first; empty means the CLI's own default model. */
  models: readonly AgentChoice[];
  /** Effort levels for the CLI's effort option; empty means the CLI's own default effort. */
  efforts: readonly AgentChoice[];
  /** The effort a run uses until the user picks another; one of `efforts`. */
  defaultEffort?: string;
  /** Official install instructions, shown while the CLI is not installed. */
  setupUrl?: string;
  /** The Terminal command that starts the CLI's own subscription sign-in. */
  signInCommand?: string;
  /**
   * Operating systems where the editor cannot start this CLI with its security settings intact,
   * each with the reason shown to the user. Detection reports `unsupported-platform` there without
   * starting the CLI.
   */
  unsupportedPlatforms?: Partial<Record<NodeJS.Platform, string>>;
  policy: AgentPolicy;
}

// Static by design (VTL-30/VTL-51): no remote config. Sources and dates follow the VTL-29 spike.
export const AGENT_DEFINITIONS: readonly AgentDefinition[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    binary: "claude",
    minVersion: "2.1.268",
    optInFlag: "--bare",
    authStatusArgs: ["auth", "status"],
    // Exact IDs, so the picker names the model that runs; a new release needs a manual update here.
    // Sonnet stays first, the default, so runs do not move to a pricier model on their own.
    models: [
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-fable-5-1", label: "Fable 5.1" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5" },
    ],
    // `claude --help` 2.1.309; every model above accepts all five levels.
    efforts: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra high" },
      { id: "max", label: "Max" },
    ],
    defaultEffort: "high",
    setupUrl: "https://code.claude.com/docs/en/setup",
    signInCommand: "claude",
    // https://code.claude.com/docs/en/sandboxing: on native Windows the sandbox does not run, and with
    // `failIfUnavailable` Claude Code exits at startup. The run needs both (see the adapter), because
    // the sandbox is what keeps Bash out of the store-key folders.
    unsupportedPlatforms: {
      win32: "Claude Code's sandbox does not run on native Windows, and the editor starts Claude Code only inside it, so that its commands cannot read your store upload keys.",
    },
    policy: {
      level: "supported",
      reason: "Runs the official Claude Code CLI that you installed and signed in to with your own Claude subscription.",
      consequences: "Runs count toward your Claude plan's usage limits.",
      sourceUrl: "https://code.claude.com/docs/en/legal-and-compliance",
      checkedAt: "2026-10-15",
    },
  },
  {
    id: "codex",
    name: "Codex",
    binary: "codex",
    // The first version verified to honour the permission profile that closes the store key folder.
    minVersion: "0.166.0",
    authStatusArgs: ["login", "status"],
    // Codex has no stable model aliases and no model-list command; models were withdrawn before.
    models: [],
    // `model_reasoning_effort` levels depend on the model, and the CLI default model is not pinned.
    efforts: [],
    setupUrl: "https://developers.openai.com/codex/quickstart",
    signInCommand: "codex login",
    policy: {
      level: "supported",
      reason: "Runs the official Codex CLI that you installed and signed in to with ChatGPT.",
      consequences: "Runs count toward your ChatGPT plan's Codex usage limits.",
      sourceUrl: "https://learn.chatgpt.com/codex/app-server",
      checkedAt: "2026-10-15",
    },
  },
  {
    // No adapter yet: it has no auth-status command and its stream was never run, because
    // running `agy -p` from a coding agent is the case the account-ban risk applies to.
    id: "agy",
    name: "Antigravity",
    binary: "agy",
    models: [],
    efforts: [],
    policy: {
      level: "at-own-risk",
      reason: "Google's terms do not allow third-party apps to run agy on consumer plans.",
      consequences: "Using it here may get your Antigravity and Gemini CLI accounts restricted or banned.",
      sourceUrl: "https://antigravity.google/terms",
      checkedAt: "2026-10-15",
    },
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    binary: "gemini",
    models: [],
    efforts: [],
    policy: {
      level: "unavailable",
      reason: "Since 18 June 2026 Gemini CLI no longer serves individual subscriptions (free, Google AI Pro, Ultra).",
      consequences: "Screenshot Studio cannot start Gemini CLI.",
      sourceUrl: "https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli",
      checkedAt: "2026-10-15",
    },
  },
];

const PASSTHROUGH_ENV = new Set([
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "TEMP", "TMP", "LANG", "LANGUAGE", "TERM", "TZ",
  "CLAUDE_CONFIG_DIR", "CODEX_HOME",
  "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "SSL_CERT_DIR",
  "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "HOMEDRIVE", "HOMEPATH",
  // Windows system locations and machine facts that Node, Rust and cmd.exe tools read; none is a secret.
  "SYSTEMDRIVE", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS", "USERNAME",
]);
const PASSTHROUGH_PREFIXES = ["LC_", "XDG_"];

/**
 * The only environment an agent CLI ever sees. An allowlist, because any API key or provider switch
 * (`ANTHROPIC_API_KEY`, `CODEX_API_KEY`, `CLAUDE_CODE_USE_BEDROCK`, ...) silently moves the CLI off
 * the user's subscription, and the server environment may hold unrelated secrets.
 */
export function agentEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(source).filter(([name, value]) => {
    const key = name.toUpperCase();
    return value !== undefined
      && (PASSTHROUGH_ENV.has(key) || PASSTHROUGH_PREFIXES.some((prefix) => key.startsWith(prefix)));
  })) as NodeJS.ProcessEnv;
  // `screenshots upload` refuses to run under this marker, so an agent does not run it by accident.
  env.SCREENSHOT_STUDIO_AGENT = "1";
  // Claude Code would load a project's CLAUDE.md and AGENTS.md as instructions even under
  // `--restricted`, and an imported project's guides are untrusted.
  env.CLAUDE_CODE_DISABLE_CLAUDE_MDS = "1";
  return env;
}

export interface AgentSpawnOptions {
  env: NodeJS.ProcessEnv;
  cwd?: string;
  /** Written to stdin, so user text never becomes an argv token the CLI could parse as a flag. */
  input?: string;
  /** Mandatory outer process isolation for comparison probes and runs. */
  sandbox?: AgentCommand;
  /** Defaults to the server's platform; tests pass another one. */
  platform?: NodeJS.Platform;
  /** File access for Windows command resolution; tests model a Windows disk with it. */
  fs?: CommandFileSystem;
}

/**
 * Spawns an agent CLI without a shell, as its own process group on POSIX so the whole tree can be
 * killed. On Windows the binary is first resolved to an absolute executable (see
 * `resolveAgentCommand`), so neither cmd.exe nor the project folder takes part in finding it.
 * Throws `AgentCommandError` when the CLI is missing or cannot be started without a shell.
 */
export function spawnAgentProcess(
  binary: string,
  args: readonly string[],
  options: AgentSpawnOptions,
): ChildProcess {
  const platform = options.platform ?? process.platform;
  const { command, args: argv } = resolveAgentCommand(binary, args, { env: options.env, platform, fs: options.fs });
  const { sandbox } = options;
  const child = spawn(sandbox?.command ?? command, sandbox ? [...sandbox.args, command, ...argv] : argv, {
    cwd: options.cwd,
    env: options.env,
    stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    // A detached Windows child gets a console of its own; taskkill reaches the tree without it.
    detached: platform !== "win32",
    shell: false,
    windowsHide: true,
  });
  // A CLI that exits before reading stdin raises EPIPE here; its exit is reported by the child.
  child.stdin?.on("error", () => undefined);
  child.stdin?.end(options.input);
  return child;
}

/** taskkill by absolute path, so neither PATH nor the working directory chooses the program. */
export function taskkillPath(env: NodeJS.ProcessEnv = process.env): string {
  return win32.join(windowsEnvValue(env, "SYSTEMROOT") ?? "C:\\Windows", "System32", "taskkill.exe");
}

/**
 * Signals the process group on POSIX and waits for taskkill on Windows. A child in another
 * POSIX group can outlive Stop, so comparison isolation must be inherited independently.
 */
export function killProcessTree(child: ChildProcess, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (child.pid === undefined) return Promise.resolve();
  if (platform === "win32") {
    // An exited child's PID may already belong to another process, and taskkill /T finds the tree
    // only through living parents, so there is nothing safe left to kill.
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const fallback = () => {
        child.kill("SIGKILL");
        resolve();
      };
      try {
        spawn(taskkillPath(), ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, shell: false })
          .once("error", fallback)
          .once("close", () => resolve());
      } catch {
        fallback();
      }
    });
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // macOS reports EPERM, not ESRCH, for a group whose only member is an unreaped zombie.
    if (errorCode(error) !== "ESRCH" && errorCode(error) !== "EPERM") throw error;
  }
  return Promise.resolve();
}

export type AgentProbeResult =
  | { kind: "missing" }
  | { kind: "timeout" }
  | { kind: "failed" }
  | { kind: "exited"; code: number; stdout: string; stderr: string };

const PROBE_OUTPUT_LIMIT = 64 * 1024;

/** Runs a short status command; resolves on timeout without waiting for orphaned output pipes. */
export function runAgentProbe(
  binary: string,
  args: readonly string[],
  options: AgentSpawnOptions & { timeoutMs: number; signal?: AbortSignal },
): Promise<AgentProbeResult> {
  if (options.signal?.aborted) return Promise.resolve({ kind: "failed" });
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnAgentProcess(binary, args, options);
    } catch (error) {
      resolve(error instanceof AgentCommandError && error.reason === "missing" ? { kind: "missing" } : { kind: "failed" });
      return;
    }
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      stdout = (stdout + chunk).slice(0, PROBE_OUTPUT_LIMIT);
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(0, PROBE_OUTPUT_LIMIT);
    });
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", stop);
      child.stdout?.destroy();
      child.stderr?.destroy();
      void killProcessTree(child, options.platform).then(() => resolve({ kind: "timeout" }));
    };
    const timer = setTimeout(stop, options.timeoutMs);
    options.signal?.addEventListener("abort", stop, { once: true });
    child.once("error", (error) => {
      if (stopping) return;
      options.signal?.removeEventListener("abort", stop);
      clearTimeout(timer);
      resolve(errorCode(error) === "ENOENT" ? { kind: "missing" } : { kind: "failed" });
    });
    child.once("close", (code) => {
      if (stopping) return;
      options.signal?.removeEventListener("abort", stop);
      clearTimeout(timer);
      // A null code means a signal killed the CLI, so it gave no answer to read.
      resolve(code === null ? { kind: "failed" } : { kind: "exited", code, stdout, stderr });
    });
  });
}
