// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFile, type ChildProcess } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { isRecord } from "@web/lib/json-guards.js";
import { killProcessTree, spawnAgentProcess } from "./agents.server.js";
import { STUDIO_PERMISSION_PROFILE } from "./codex-adapter.server.js";

/*
 * A concepts run is read-only only as far as the CLI's own tools and sandbox reach. Hooks and MCP
 * servers that an administrator configures run outside both, so the run is refused where they exist
 * or cannot be ruled out. Each check answers with what it found, or null.
 */

const UNREADABLE = "administrator settings that cannot be read";
const REPLACED = "administrator settings that replace the run's limits";

function configured(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return typeof value !== "object" || Object.keys(value).length > 0;
}

export interface ClaudeManagedPaths {
  managedDir: string;
  /** macOS device management profiles. */
  preferencesDir: string | null;
}

// Claude Code does not run on native Windows here, so only its POSIX locations matter.
function defaultClaudePaths(): ClaudeManagedPaths {
  return process.platform === "darwin"
    ? { managedDir: "/Library/Application Support/ClaudeCode", preferencesDir: "/Library/Managed Preferences" }
    : { managedDir: "/etc/claude-code", preferencesDir: null };
}

const CLAUDE_PROFILE = "com.anthropic.claudecode.plist";
/** Settings that start programs of their own. */
const CLAUDE_COMMAND_KEYS = ["hooks", "enabledPlugins", "policyHelper"];

/** Null where nothing exists; any other failure is thrown, so it is never read as "nothing". */
async function ifPresent<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function claudeManagedComponent(
  env: NodeJS.ProcessEnv,
  { managedDir, preferencesDir }: ClaudeManagedPaths = defaultClaudePaths(),
): Promise<string | null> {
  try {
    if (await ifPresent(stat(join(managedDir, "managed-mcp.json")))) return "managed MCP servers (managed-mcp.json)";
    const dropInDir = join(managedDir, "managed-settings.d");
    const dropIns = (await ifPresent(readdir(dropInDir)) ?? [])
      .filter((name) => name.endsWith(".json") && !name.startsWith("."));
    const documents = await Promise.all([
      join(managedDir, "managed-settings.json"),
      ...dropIns.map((name) => join(dropInDir, name)),
      // The cache of server-managed settings.
      join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"), "remote-settings.json"),
    ].map((file) => ifPresent(readFile(file, "utf8"))));
    if (preferencesDir) {
      for (const file of [join(preferencesDir, CLAUDE_PROFILE), join(preferencesDir, env.USER ?? "", CLAUDE_PROFILE)]) {
        if (!await ifPresent(stat(file))) continue;
        documents.push((await promisify(execFile)("/usr/bin/plutil", ["-convert", "json", "-o", "-", file])).stdout);
      }
    }
    const startsPrograms = documents.some((document) => {
      if (document === null) return false;
      const settings: unknown = JSON.parse(document);
      return !isRecord(settings) || CLAUDE_COMMAND_KEYS.some((key) => configured(settings[key]));
    });
    return startsPrograms ? "managed settings with hooks or plugins" : null;
  } catch {
    return UNREADABLE;
  }
}

/** Layers the run sets itself or leaves out (`--ignore-user-config`); every other one is an administrator's. */
const INVOKER_LAYERS = new Set(["sessionFlags", "user", "project", "packagedDefaults"]);
const DISABLED = ["hooks", "plugins", "apps"];

/** Judges the app server's `config/read` (with layers) and `configRequirements/read` answers. */
export function codexConfigComponent(read: unknown, requirements: unknown): string | null {
  if (!isRecord(read) || !isRecord(read.config) || !Array.isArray(read.layers) || !isRecord(requirements)) return UNREADABLE;
  const { config } = read;
  const features = isRecord(config.features) ? config.features : {};
  const pinned = isRecord(requirements.requirements) && isRecord(requirements.requirements.featureRequirements)
    ? requirements.requirements.featureRequirements
    : {};
  if (config.default_permissions !== STUDIO_PERMISSION_PROFILE || config.approval_policy !== "never"
    || DISABLED.some((feature) => features[feature] !== false || pinned[feature] === true)) return REPLACED;
  for (const layer of read.layers) {
    if (!isRecord(layer) || !isRecord(layer.name)) return UNREADABLE;
    if (INVOKER_LAYERS.has(String(layer.name.type)) || layer.disabledReason) continue;
    if (!isRecord(layer.config)) return UNREADABLE;
    const { mcp_servers: servers, hooks, notify, sandbox_mode: sandboxMode } = layer.config;
    if (isRecord(servers) && Object.values(servers).some((server) => !isRecord(server) || server.enabled !== false)) {
      return "MCP servers in system or managed configuration";
    }
    if (configured(hooks) || configured(notify)) return "hooks in system or managed configuration";
    if (configured(sandboxMode)) return REPLACED;
  }
  return null;
}

const APP_SERVER_TIMEOUT_MS = 10_000;
const APP_SERVER_OUTPUT_LIMIT = 4 * 1024 * 1024;

/**
 * Asks Codex itself for its configuration, under the run's own overrides, so system, device
 * management and cloud layers are read as the run would read them. It starts no model and no server.
 */
export async function codexManagedComponent(
  runArgs: readonly string[],
  { binary, env, cwd }: { binary: string; env: NodeJS.ProcessEnv; cwd: string },
): Promise<string | null> {
  const overrides = runArgs.flatMap((token, index) => (
    token === "-c" || token === "--enable" || token === "--disable" ? [token, runArgs[index + 1]!] : []
  ));
  const requests = [
    { id: 1, method: "initialize", params: { clientInfo: { name: "screenshot-studio", version: "1" } } },
    { method: "initialized" },
    { id: 2, method: "config/read", params: { includeLayers: true, cwd } },
    { id: 3, method: "configRequirements/read" },
  ].map((request) => `${JSON.stringify(request)}\n`).join("");
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawnAgentProcess(binary, ["app-server", ...overrides], { env, cwd, input: requests, keepInput: true });
    } catch {
      resolve(UNREADABLE);
      return;
    }
    const answers = new Map<unknown, unknown>();
    let buffer = "";
    let done = false;
    const finish = (found: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      void killProcessTree(child);
      resolve(found);
    };
    const timer = setTimeout(() => finish(UNREADABLE), APP_SERVER_TIMEOUT_MS);
    child.once("error", () => finish(UNREADABLE)).once("close", () => finish(UNREADABLE));
    child.stderr?.resume();
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
      const lines = (buffer + chunk).split("\n");
      buffer = lines.pop()!;
      if (buffer.length > APP_SERVER_OUTPUT_LIMIT) return finish(UNREADABLE);
      for (const line of lines) {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        // The server's own requests and notifications carry a `method`; only answers count.
        if (isRecord(message) && message.method === undefined) answers.set(message.id, message.result);
      }
      if (answers.has(2) && answers.has(3)) finish(codexConfigComponent(answers.get(2), answers.get(3)));
    });
  });
}
