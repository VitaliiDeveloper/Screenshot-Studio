// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { MAKE_IT_SELL } from "@screenshot-studio/core/agent-prompts";
import { isRecord } from "@web/lib/json-guards.js";
import {
  failedRun,
  jsonLineNormalizer,
  progressEvent,
  projectInstructions,
  summary,
  text,
  type CliFailure,
} from "./agent-adapter.server.js";
import type { AgentAdapter, AgentEvent, AgentRunRequest, AgentStep } from "./agent-session.server.js";
import { codexAuthStoreOverride } from "./codex-auth-store.server.js";

// Wording from codex-rs: usage limits in protocol/src/error.rs, sign-in loss in
// login/src/auth/manager.rs (refresh-token failures) and HTTP 401s.
const FAILURE: CliFailure = {
  usageLimit: /hit your (?:usage limit|spend cap)|out of credits|quota exceeded/i,
  notAuthorized: /access token could not be refreshed|sign in again|\b401 unauthorized\b|login is required|not logged in/i,
  resets: /\btry again at ([^.\n]+)/i,
  messages: {
    "usage-limit": "Your ChatGPT plan's Codex usage limit is reached",
    "not-authorized": "Codex is not signed in with your ChatGPT subscription. Sign in from Terminal with `codex login`",
    failed: "Codex stopped with an error",
  },
  // UsageNotIncluded: the sign-in works, but the plan has no Codex, so no limit will reset.
  explained: [{
    pattern: /to use codex with your chatgpt plan/i,
    message: "Your ChatGPT plan does not include Codex. Upgrade the plan to use Codex",
  }],
};

// Default-on features whose tools reach past the shell, patch and plan tools: connectors, plugins,
// browsers, computer use, memories, sub-agents and tool installs. A model can select sub-agent tools despite
// `multi_agent`, so `args` also sets `agents.enabled=false`.
const DISABLED_FEATURES = [
  "apps", "plugins", "remote_plugin", "browser_use", "browser_use_external", "in_app_browser",
  "computer_use", "memories", "multi_agent", "tool_suggest", "hooks",
  "skill_mcp_dependency_install",
];
const PLANNING = "Plan the work as a short checklist with the update_plan tool and keep each step's status current.";
const ILLUSTRATION_GUIDE = [
  "The user authorizes the built-in image_generation tool for original illustrations in this edit only. Choose the illustrated direction yourself unless one was selected or assigned.",
  "Inspect the captures first. Generate one coherent scene per benefit, up to three images total. Reuse the first image as visual reference for the others. Keep the same subject, palette and texture, varying action and silhouette.",
  "Generate art only, without type, product UI or devices. Compose it prominently beside the real evidence, allowing space for editable headlines and captures. Plan for the actual image background.",
  "Use only the built-in tool. Import each returned image path with `screenshots asset import <path> --project ./app-store-screenshots.json` and place it as a separate editable image layer. Use the original captures unchanged for UI.",
  "If generation fails or is unavailable, report it and stop. Never call an API, another agent, or a substitute generator.",
].join(" ");

const DIRECTIONS = ["Lived moment", "Object metaphor", "Graphic rhythm", "Editorial close-up", "Miniature world", "First-person view"];

function planningInstructions(request: AgentRunRequest): string {
  if (request.mode !== "illustrate") return PLANNING;
  const instructions = `${PLANNING}\n${ILLUSTRATION_GUIDE}`;
  if (!request.context.skillPath || !request.attachments.length || request.message.trim() !== MAKE_IT_SELL.request) {
    return instructions;
  }
  const direction = DIRECTIONS[Math.floor(Math.random() * DIRECTIONS.length)];
  return `${instructions}\nUse the assigned art direction: ${direction}. Follow its row in the art-direction guide for the entire set. Keep the shopper's outcome and real evidence fixed. Respect existing brand art and explicit choices.`;
}

// Item types that start when the agent invokes a tool (exec_events.rs).
const TOOL_ITEMS = new Set(["command_execution", "mcp_tool_call", "collab_tool_call", "web_search"]);
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * A TOML basic string, so `-c` never falls back to the raw literal. JSON escapes are TOML escapes,
 * except that TOML rejects a raw U+007F and escaped lone surrogates.
 */
export function tomlString(value: string): string {
  return JSON.stringify(value.replace(LONE_SURROGATE, "\uFFFD")).replaceAll("\u007f", "\\u007F");
}

/**
 * Pins Codex's native Windows sandbox to MXC. Without a selection Codex may fall back to the
 * `unelevated` sandbox, which does not enforce denied read paths, so the store-key folders would be
 * readable; an explicit `mxc` fails instead when the device or policy cannot provide it.
 * `--ignore-user-config` drops the user's own `[windows]` choice, so the run always states it.
 */
export function windowsSandboxOverride(platform: NodeJS.Platform): string[] {
  return platform === "win32" ? ["-c", 'windows.sandbox="mxc"'] : [];
}

export const STUDIO_PERMISSION_PROFILE = "studio";

/** Always preserve the denied folders, including in the read-only profile. */
export function storeKeysClosed(directories: readonly string[], profile: ":workspace" | ":read-only" = ":workspace"): string[] {
  return [
    "-c", `default_permissions="${STUDIO_PERMISSION_PROFILE}"`,
    "-c", `permissions.${STUDIO_PERMISSION_PROFILE}.extends="${profile}"`,
    "-c", `permissions.${STUDIO_PERMISSION_PROFILE}.filesystem={${directories.map((directory) => `${tomlString(directory)}="none"`).join(",")}}`,
  ];
}

function itemEvents(event: unknown, item: Record<string, unknown>): AgentEvent[] {
  if (item.type === "todo_list") {
    if (!Array.isArray(item.items)) return [];
    return progressEvent(item.items.filter(isRecord).map((todo): AgentStep => ({
      label: text(todo.text) ?? "",
      status: todo.completed === true ? "completed" : "pending",
    })));
  }
  if (event === "item.started" && TOOL_ITEMS.has(String(item.type))) {
    return [{ type: "tool-use", tool: String(item.type), command: text(item.command), path: null }];
  }
  if (event !== "item.completed") return [];
  if (item.type === "agent_message") {
    const value = text(item.text);
    return value ? [{ type: "text", text: value }] : [];
  }
  // A patch has no started item; it is reported once applied.
  if (item.type !== "file_change" || !Array.isArray(item.changes)) return [];
  return item.changes.filter(isRecord).map((change): AgentEvent => ({
    type: "tool-use", tool: "file_change", command: null, path: text(change.path),
  }));
}

/** Codex `exec --json` (ThreadEvent JSONL), sandboxed to the project folder as `workspace-write` is. */
export const codexAdapter: AgentAdapter = {
  agentId: "codex",
  args(request, platform = process.platform) {
    return [
      "exec",
      "--json",
      // The flag takes several values, so each image is a value of its own flag and a later flag
      // keeps the trailing `-` out of the list. The files are named by the server, never the client.
      ...request.attachments.flatMap((file) => ["--image", file]),
      // Drops $CODEX_HOME/config.toml (MCP servers, hooks, project trust) and the execpolicy rules
      // whose `allow` decisions run commands outside the sandbox. Auth still comes from CODEX_HOME.
      "--ignore-user-config",
      "--ignore-rules",
      // Project folders are rarely Git checkouts; the run snapshot and Undo run stand in for Git.
      "--skip-git-repo-check",
      // Writes only to the project folder and temp directories, without network. Never
      // `--dangerously-bypass-approvals-and-sandbox`, and no `--add-dir`: it adds writable roots,
      // while the sandbox already reads the skill. No `--sandbox`: it overrides this profile.
      ...storeKeysClosed(request.context.storeCredentialsDirs, request.mode === "concepts" ? ":read-only" : ":workspace"),
      ...windowsSandboxOverride(platform),
      "-c", 'approval_policy="never"',
      "-c", 'web_search="disabled"',
      "-c", "agents.enabled=false",
      // No budget for the project's AGENTS.md, which an imported project may ship as instructions.
      "-c", "project_doc_max_bytes=0",
      ...codexAuthStoreOverride(request.context.codexAuthStore ?? "file"),
      "-c", "tools.update_plan.enabled=true",
      request.mode === "illustrate" ? "--enable" : "--disable", "image_generation",
      ...DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]),
      "-c", `developer_instructions=${tomlString(projectInstructions(request, planningInstructions(request)))}`,
      "-",
    ];
  },
  normalizer() {
    let lastMessage: string | null = null;
    // `error` events also announce retries, so only a turn's end or the exit is terminal.
    let lastError = "";
    return jsonLineNormalizer(
      (event) => {
        if (event.type === "error") lastError = text(event.message) ?? lastError;
        if (event.type === "turn.completed") {
          return [{ type: "done", status: "completed", summary: summary(lastMessage), durationMs: null }];
        }
        if (event.type === "turn.failed") {
          return failedRun(FAILURE, (isRecord(event.error) ? text(event.error.message) : null) ?? lastError, null);
        }
        if (!isRecord(event.item)) return [];
        if (event.type === "item.completed" && event.item.type === "agent_message") {
          lastMessage = text(event.item.text) ?? lastMessage;
        }
        return itemEvents(event.type, event.item);
      },
      (stderr) => failedRun(FAILURE, `${lastError}\n${stderr}`, null),
    );
  },
};
