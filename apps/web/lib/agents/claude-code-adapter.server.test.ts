// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentEvent, AgentRunRequest } from "./agent-session.server.js";
import { claudeCodeAdapter } from "./claude-code-adapter.server.js";

// Synthetic stream-json fixtures built from the documented Claude Code shapes (VTL-29 spike); the
// exact usage-limit and not-authorized payloads are still unverified against a real run.
async function normalize(fixture: string, exit = { code: 0, stderr: "" }): Promise<AgentEvent[]> {
  const output = await readFile(new URL(`./fixtures/${fixture}`, import.meta.url), "utf8");
  const normalizer = claudeCodeAdapter.normalizer();
  return [...output.split("\n").flatMap((line) => normalizer.line(line)), ...normalizer.end(exit)];
}

function normalizeLines(...lines: object[]): AgentEvent[] {
  const normalizer = claudeCodeAdapter.normalizer();
  return lines.flatMap((line) => normalizer.line(JSON.stringify(line)));
}

function toolUse(id: string | undefined, name: string, input: object): object {
  return { type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } };
}

function toolResults(ids: (string | undefined)[], result: object): object {
  const content = ids.map((id) => ({ type: "tool_result", tool_use_id: id }));
  return { type: "user", message: { content }, tool_use_result: result };
}

const REQUEST: AgentRunRequest = {
  message: "Add German",
  mode: "edit",
  model: "claude-sonnet-5-5",
  effort: "high",
  context: { bundledGuidePath: "/app/cli/project-agent-guide.md", skillPath: "/app/skills/screenshot-studio/SKILL.md", codexAuthStore: null, storeCredentialsDirs: ["/data/store-keys", "/user/store-keys"] },
  attachments: [],
};

describe("Claude Code adapter", () => {
  it("normalizes text, CLI commands and step progress into one completed run", async () => {
    expect(await normalize("claude-stream-success.ndjson")).toEqual([
      { type: "text", text: "I'll add German to the project." },
      {
        type: "progress", step: 2, total: 3,
        steps: [
          { label: "Read project", status: "completed" },
          { label: "Add locale DE", status: "in_progress" },
          { label: "Validate project", status: "pending" },
        ],
      },
      {
        type: "tool-use", tool: "Bash", path: null,
        command: "screenshots locale add de --from en --project ./app-store-screenshots.json",
      },
      { type: "tool-use", tool: "Read", command: null, path: "/project/AGENTS.md" },
      { type: "done", status: "completed", summary: "Added DE to 4 screens.", durationMs: 100000 },
    ]);
  });

  it("skips configured MCP servers and denies MCP tools during comparison", () => {
    const args = claudeCodeAdapter.args({ ...REQUEST, mode: "concepts" });
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    for (const mode of ["edit", "critic"] as const) {
      expect(claudeCodeAdapter.args({ ...REQUEST, mode })).not.toContain("--strict-mcp-config");
    }
    expect(args).toContain("--restricted");
    expect(args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--permission-mode"))).toContain("mcp__*");
  });

  // Shapes captured from Claude Code 2.1.336, which replaces TodoWrite with the Task tools.
  it("builds step progress from TaskCreate and TaskUpdate results", async () => {
    const events = await normalize("claude-stream-tasks.ndjson");

    expect(events.map(({ type }) => type)).toEqual([...Array<string>(6).fill("progress"), "done"]);
    expect(events[2]).toMatchObject({ step: 1, total: 3 });
    expect(events[5]).toEqual({
      type: "progress", step: 2, total: 2,
      steps: [
        { label: "Read project", status: "completed" },
        { label: "Add locale German", status: "in_progress" },
      ],
    });
  });

  it("never pairs a Task call and a result that have no tool-use id", () => {
    expect(normalizeLines(
      toolUse(undefined, "TaskCreate", { subject: "Read project" }),
      toolResults([undefined], { task: { id: "1" } }),
    )).toEqual([]);
  });

  it("does not share one tool_use_result between two results on a line", () => {
    expect(normalizeLines(
      toolUse("c1", "TaskCreate", { subject: "Read project" }),
      toolUse("c2", "TaskCreate", { subject: "Add locale" }),
      toolResults(["c1", "c2"], { task: { id: "1" } }),
    )).toEqual([]);
  });

  it("accepts numeric task ids and matches them to string ones", () => {
    expect(normalizeLines(
      toolUse("c1", "TaskCreate", { subject: "Read project" }),
      toolResults(["c1"], { task: { id: 1 } }),
      toolUse("u1", "TaskUpdate", { taskId: "1", status: "in_progress" }),
      toolResults(["u1"], { success: true }),
      toolUse("u2", "TaskUpdate", { taskId: 1, status: "completed" }),
      toolResults(["u2"], { success: true }),
    )).toMatchObject([
      { steps: [{ label: "Read project", status: "pending" }] },
      { steps: [{ label: "Read project", status: "in_progress" }] },
      { steps: [{ label: "Read project", status: "completed" }] },
    ]);
  });

  it("offers and pre-approves both the Task tools and the older TodoWrite", () => {
    const args = claudeCodeAdapter.args(REQUEST);
    const tools = ["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"];

    expect(args[args.indexOf("--tools") + 1]?.split(",")).toEqual(expect.arrayContaining(tools));
    expect(args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools")))
      .toEqual(expect.arrayContaining(tools));
  });

  it("ignores the init and tool-result lines that verbose output adds", () => {
    const normalizer = claudeCodeAdapter.normalizer();
    expect(normalizer.line(JSON.stringify({ type: "system", subtype: "init", cwd: "/project", tools: ["Bash"] }))).toEqual([]);
    expect(normalizer.line(JSON.stringify({
      type: "user",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "secret tool output" }] },
    }))).toEqual([]);
  });

  it("reports usage limits and lost sign-in as typed states", async () => {
    expect(await normalize("claude-stream-usage-limit.ndjson")).toEqual([
      { type: "error", code: "usage-limit", message: expect.any(String), resets: "3pm (Europe/Kyiv)" },
      { type: "done", status: "failed", summary: null, durationMs: 2400 },
    ]);
    expect(await normalize("claude-stream-not-authorized.ndjson")).toEqual([
      { type: "error", code: "not-authorized", message: expect.stringMatching(/sign in/i), resets: null },
      { type: "done", status: "failed", summary: null, durationMs: 300 },
    ]);
  });

  it("classifies failures from stderr or the result but never forwards their text", async () => {
    const normalizer = claudeCodeAdapter.normalizer();
    const crash = normalizer.end({ code: 1, stderr: "Error: EACCES /Users/owner/secret-path token=abc" });
    expect(crash).toEqual([
      { type: "error", code: "failed", message: "Claude Code stopped with an error", resets: null },
      { type: "done", status: "failed", summary: null, durationMs: null },
    ]);
    expect(claudeCodeAdapter.normalizer().end({ code: 1, stderr: "You've hit your weekly limit · resets Mon 9am" }))
      .toMatchObject([{ type: "error", code: "usage-limit", resets: "Mon 9am" }, { type: "done" }]);

    const failedResult = claudeCodeAdapter.normalizer().line(JSON.stringify({
      type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 5,
      result: "EACCES: permission denied, open '/Users/owner/Library/secret.json'",
    }));
    expect(failedResult[0]).toEqual({
      type: "error", code: "failed", message: "Claude Code stopped with an error", resets: null,
    });
    expect(JSON.stringify(failedResult)).not.toContain("/Users/owner");
  });

  it("restricts the CLI and never passes --bare or the user message as argv", () => {
    const args = claudeCodeAdapter.args(REQUEST);

    expect(args).not.toContain("--bare");
    expect(args).not.toContain(REQUEST.message);
    expect(args).toEqual(expect.arrayContaining(["-p", "--restricted", "--permission-prompts", "none"]));
    expect(args.slice(args.indexOf("--permission-mode"), args.indexOf("--permission-mode") + 2))
      .toEqual(["--permission-mode", "dontAsk"]);
    expect(args.slice(args.indexOf("--output-format"), args.indexOf("--output-format") + 2))
      .toEqual(["--output-format", "stream-json"]);
    expect(args).toContain("--verbose");
    const disallowed = args.slice(args.indexOf("--disallowedTools") + 1, args.indexOf("--permission-mode"));
    expect(disallowed).toEqual(expect.arrayContaining(["WebSearch", "WebFetch", "mcp__*", "Bash(screenshots dev *)"]));
    expect(JSON.parse(args[args.indexOf("--settings") + 1] ?? "")).toEqual({
      sandbox: {
        enabled: true,
        allowUnsandboxedCommands: false,
        failIfUnavailable: true,
        filesystem: { denyRead: ["/data/store-keys", "/user/store-keys"], denyWrite: ["/data/store-keys", "/user/store-keys"] },
      },
      permissions: { deny: ["Read(//data/store-keys/**)", "Read(//user/store-keys/**)"] },
    });
    expect(args[args.indexOf("--append-system-prompt") + 1]).toContain("/app/cli/project-agent-guide.md");
    expect(args.slice(-8)).toEqual([
      "--add-dir", "/app/skills/screenshot-studio", "--add-dir", "/app/cli", "--model", "claude-sonnet-5-5", "--effort", "high",
    ]);
    expect(claudeCodeAdapter.args({ ...REQUEST, model: null, effort: null })).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^--(?:model|effort)$/)]),
    );
  });

  it("adds the run folder and lists the images in the prompt, not in the user message", () => {
    const args = claudeCodeAdapter.args({ ...REQUEST, attachments: ["/tmp/runs/1/run-a/1.png", "/tmp/runs/1/run-a/2.jpg"] });

    expect(args.filter((_, index) => args[index - 1] === "--add-dir"))
      .toEqual(["/app/skills/screenshot-studio", "/app/cli", "/tmp/runs/1/run-a"]);
    const prompt = args[args.indexOf("--append-system-prompt") + 1];
    expect(prompt).toContain("/tmp/runs/1/run-a/1.png\n/tmp/runs/1/run-a/2.jpg");
    expect(prompt).toContain("screenshots asset import <path>");
    expect(args).not.toContain(REQUEST.message);
    expect(claudeCodeAdapter.args(REQUEST).join(" ")).not.toContain("run-a");
  });

  it("points edit runs at the art-direction and translation guides and critic runs at the read-only critic rules", () => {
    const prompt = (request: AgentRunRequest) => {
      const args = claudeCodeAdapter.args(request);
      return args[args.indexOf("--append-system-prompt") + 1];
    };

    const edit = prompt(REQUEST);
    expect(edit).toContain(join("/app/skills/screenshot-studio/references/art-direction.md"));
    expect(edit).toContain(join("/app/skills/screenshot-studio/references/translation.md"));
    expect(edit).not.toContain("critic.md");

    const critic = prompt({ ...REQUEST, mode: "critic" });
    expect(critic).toContain(join("/app/skills/screenshot-studio/references/critic.md"));
    expect(critic).toContain("This run is read-only");
    expect(critic).not.toContain("art-direction.md");
    expect(critic).not.toContain("translation.md");
  });
});
