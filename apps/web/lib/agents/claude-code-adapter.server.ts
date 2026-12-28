// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { dirname } from "node:path";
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
import type { AgentAdapter, AgentEvent, AgentStep } from "./agent-session.server.js";

const FAILURE: CliFailure = {
  usageLimit: /(?:hit|reached) your [\w ]*limit|spend limit|usage limit/i,
  notAuthorized: /not logged in|please run \/login|invalid api key|oauth token (?:has )?expired|authentication[_ ](?:error|failed)/i,
  resets: /\bresets? (?:at )?([^\n·]+)/i,
  messages: {
    "usage-limit": "Your Claude subscription usage limit is reached",
    "not-authorized": "Claude Code is not signed in with your subscription. Sign in from Terminal with `claude`",
    failed: "Claude Code stopped with an error",
  },
};

// Current Claude Code plans with the Task tools; `TodoWrite` is what older or opted-out setups offer.
const PLAN_TOOLS = ["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"];

function stepStatus(value: unknown): AgentStep["status"] {
  return value === "completed" || value === "in_progress" ? value : "pending";
}

function todoProgress(input: Record<string, unknown>): AgentEvent[] {
  if (!Array.isArray(input.todos)) return [];
  return progressEvent(input.todos.filter(isRecord).map((todo): AgentStep => ({
    label: text(todo.content) ?? "",
    status: stepStatus(todo.status),
  })));
}

function taskId(value: unknown): string | null {
  return Number.isFinite(value) ? String(value) : text(value);
}

/**
 * The Task tools change one task per call and only the result names a new task's id, so one run's
 * list is rebuilt from each call and applied when its result confirms it.
 */
function taskTracker() {
  const calls = new Map<string, { tool: string; input: Record<string, unknown> }>();
  const tasks = new Map<string, AgentStep>();
  return {
    call(id: string | null, tool: string, input: Record<string, unknown>): void {
      if (id) calls.set(id, { tool, input });
    },
    results(message: Record<string, unknown>): AgentEvent[] {
      const content = isRecord(message.message) ? message.message.content : null;
      const result = message.tool_use_result;
      if (!Array.isArray(content) || !isRecord(result)) return [];
      // A line carries one `tool_use_result`, so it cannot be attributed among several results.
      const [block, ...others] = content.filter(isRecord).filter((item) => item.type === "tool_result");
      if (!block || others.length > 0) return [];
      const call = calls.get(text(block.tool_use_id) ?? "");
      if (!call || block.is_error === true) return [];
      const created = call.tool === "TaskCreate" && isRecord(result.task) ? taskId(result.task.id) : null;
      const id = created ?? taskId(call.input.taskId);
      if (!id) return [];
      if (created) {
        tasks.set(id, { label: text(call.input.subject) ?? "", status: "pending" });
      } else {
        const task = tasks.get(id);
        if (!task || result.success !== true) return [];
        if (call.input.status === "deleted") tasks.delete(id);
        else {
          tasks.set(id, {
            label: text(call.input.subject) ?? task.label,
            status: call.input.status === undefined ? task.status : stepStatus(call.input.status),
          });
        }
      }
      return progressEvent([...tasks.values()]);
    },
  };
}

function assistantEvents(message: unknown, tasks: ReturnType<typeof taskTracker>): AgentEvent[] {
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  return message.content.filter(isRecord).flatMap((block): AgentEvent[] => {
    const value = text(block.text);
    if (block.type === "text") return value ? [{ type: "text", text: value }] : [];
    if (block.type !== "tool_use" || !isRecord(block.input)) return [];
    const tool = text(block.name) ?? "unknown";
    if (tool === "TodoWrite") return todoProgress(block.input);
    if (PLAN_TOOLS.includes(tool)) {
      tasks.call(text(block.id), tool, block.input);
      return [];
    }
    return [{
      type: "tool-use",
      tool,
      command: tool === "Bash" ? text(block.input.command) : null,
      path: text(block.input.file_path) ?? text(block.input.path),
    }];
  });
}

function resultEvents(result: Record<string, unknown>): AgentEvent[] {
  const durationMs = typeof result.duration_ms === "number" ? result.duration_ms : null;
  if (result.is_error !== true && result.subtype === "success") {
    return [{ type: "done", status: "completed", summary: summary(text(result.result)), durationMs }];
  }
  return failedRun(FAILURE, text(result.result) ?? "", durationMs);
}

/** Claude Code `-p --output-format stream-json`, restricted per the VTL-29 spike. */
export const claudeCodeAdapter: AgentAdapter = {
  agentId: "claude-code",
  args(request) {
    return [
      "-p",
      "--output-format", "stream-json",
      // Print mode refuses stream-json without it, unless the user's own config sets `verbose`.
      "--verbose",
      // Never `--bare`: it ignores the subscription login. `--restricted` drops user/project
      // settings, hooks and MCP, and keeps shell and web tools off unless named in `--tools`.
      "--restricted",
      // `--restricted` is not documented to skip every MCP server; in a comparison this does.
      ...(request.mode === "concepts" ? ["--strict-mcp-config"] : []),
      "--tools", [...(request.mode === "concepts" ? [] : ["Bash"]), "Read", "Glob", "Grep", ...PLAN_TOOLS].join(","),
      "--allowedTools", ...(request.mode === "concepts" ? [] : ["Bash(screenshots *)"]), "Read", "Glob", "Grep", ...PLAN_TOOLS,
      "--disallowedTools", "Bash(screenshots dev *)", "WebSearch", "WebFetch", "mcp__*",
      "--permission-mode", "dontAsk",
      "--permission-prompts", "none",
      "--settings", JSON.stringify({
        sandbox: {
          enabled: true,
          failIfUnavailable: true,
          // Off: the `dangerouslyDisableSandbox` escape would let a stub `screenshots` read a key. The
          // editor renders on the agent's behalf, so no command needs to leave the sandbox.
          allowUnsandboxedCommands: false,
          filesystem: {
            denyRead: request.context.storeCredentialsDirs,
            denyWrite: request.context.storeCredentialsDirs,
          },
        },
        // The sandbox covers Bash only; `//` marks an absolute path in a permission rule.
        // shortcut: glob characters in the data root are not escaped, so this rule would miss and only
        // `--restricted`'s working-directory limit remains; escape them once the CLI documents how.
        permissions: { deny: request.context.storeCredentialsDirs.map((directory) => `Read(/${directory}/**)`) },
      }),
      "--append-system-prompt", [
        projectInstructions(
          request,
          "Plan the work as a short todo list with TaskCreate and TaskUpdate, or TodoWrite if that is what you have, and keep each item's status current.",
        ),
        // Codex sees the same images through `--image`.
        ...(request.attachments.length > 0 ? ["View the attached images with the Read tool."] : []),
      ].join("\n"),
      // The skill, the bundled guide and the images live outside the project; restricted file tools only read added directories.
      ...(request.context.skillPath ? ["--add-dir", dirname(request.context.skillPath)] : []),
      ...(request.context.bundledGuidePath ? ["--add-dir", dirname(request.context.bundledGuidePath)] : []),
      ...(request.attachments[0] ? ["--add-dir", dirname(request.attachments[0])] : []),
      ...(request.model ? ["--model", request.model] : []),
      ...(request.effort ? ["--effort", request.effort] : []),
    ];
  },
  normalizer() {
    const tasks = taskTracker();
    return jsonLineNormalizer(
      (message) => {
        if (message.type === "assistant") return assistantEvents(message.message, tasks);
        if (message.type === "user") return tasks.results(message);
        return message.type === "result" ? resultEvents(message) : [];
      },
      (stderr) => failedRun(FAILURE, stderr, null),
    );
  },
};
