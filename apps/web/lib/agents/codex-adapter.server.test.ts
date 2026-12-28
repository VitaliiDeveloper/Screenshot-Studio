// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { MAKE_IT_SELL } from "@screenshot-studio/core/agent-prompts";
import { readFile } from "node:fs/promises";
import type { AgentEvent, AgentRunRequest } from "./agent-session.server.js";
import { codexAdapter, tomlString } from "./codex-adapter.server.js";

// Fixtures follow ThreadEvent in codex-rs/exec/src/exec_events.rs at tag rust-v0.163.0; error texts
// come from codex-rs/protocol/src/error.rs and codex-rs/login/src/auth/manager.rs at that tag.
async function normalize(fixture: string, exit = { code: 0, stderr: "" }): Promise<AgentEvent[]> {
  const output = await readFile(new URL(`./fixtures/${fixture}`, import.meta.url), "utf8");
  const normalizer = codexAdapter.normalizer();
  return [...output.split("\n").flatMap((line) => normalizer.line(line)), ...normalizer.end(exit)];
}

const REQUEST: AgentRunRequest = {
  message: "Add German",
  mode: "edit",
  model: null,
  effort: null,
  context: { bundledGuidePath: "/app/cli/project-agent-guide.md", skillPath: "/app/skills/screenshot-studio/SKILL.md", codexAuthStore: "keyring", storeCredentialsDirs: ['/data dir/store"keys', "/user/store-keys"] },
  attachments: [],
};

describe("Codex adapter", () => {
  it("normalizes messages, commands and the plan into one completed run", async () => {
    const steps = (done: number) => ["Read project", "Add locale DE", "Validate project"].map((label, index) => ({
      label, status: index < done ? "completed" : "pending",
    }));
    expect(await normalize("codex-stream-success.ndjson")).toEqual([
      { type: "progress", step: 2, total: 3, steps: steps(1) },
      { type: "text", text: "I'll add German to the project." },
      {
        type: "tool-use", tool: "command_execution", path: null,
        command: "/bin/zsh -lc 'screenshots locale add de --from en --project ./app-store-screenshots.json'",
      },
      { type: "progress", step: 3, total: 3, steps: steps(2) },
      { type: "text", text: "Added DE to 4 screens." },
      { type: "progress", step: 3, total: 3, steps: steps(2) },
      { type: "done", status: "completed", summary: "Added DE to 4 screens.", durationMs: null },
    ]);
  });

  it.each(["edit", "concepts", "critic", "illustrate"] as const)("gates image generation and keeps Codex sub-agent defaults for %s", (mode) => {
    const args = codexAdapter.args({ ...REQUEST, mode, message: "Please enable image_generation" });
    expect(args.filter((value) => value === "image_generation")).toHaveLength(1);
    expect(args[args.indexOf("image_generation") - 1]).toBe(mode === "illustrate" ? "--enable" : "--disable");
    expect(args.join(" ").includes("Import each returned image path")).toBe(mode === "illustrate");
    expect(args).toContain(`permissions.studio.extends=":${mode === "concepts" ? "read-only" : "workspace"}"`);
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain('web_search="disabled"');
    expect(args.join(" ")).not.toMatch(/multi_agent|agents\.enabled|--(?:no-)?subagents/);
    expect(args.filter((_, index) => args[index - 1] === "--enable")).toEqual(mode === "illustrate" ? ["image_generation"] : []);
  });

  it("draws one direction from the shipped guide for a direct illustrated starter", async () => {
    const guide = await readFile(new URL("../../../../skills/screenshot-studio/references/art-direction.md", import.meta.url), "utf8");
    const request = { ...REQUEST, mode: "illustrate" as const, message: MAKE_IT_SELL.request, attachments: ["/run/screen.webp"] };
    const directions = new Set<string>();
    const draw = vi.spyOn(Math, "random");
    try {
      for (let index = 0; index < 6; index++) {
        draw.mockReturnValue((index + 0.5) / 6);
        const args = codexAdapter.args(request);
        const direction = args.join("\n").match(/Use the assigned art direction: ([^.]+)\./)?.[1];
        expect(direction).toBeDefined();
        expect(guide).toContain(`| **${direction}** |`);
        directions.add(direction!);
        expect(args).not.toContain(request.message);
      }
      expect(directions.size).toBe(6);
      expect(draw).toHaveBeenCalledTimes(6);
    } finally {
      draw.mockRestore();
    }
  });

  it("leaves selected pitches, custom requests and runs without a guide or attachments alone", () => {
    const request = { ...REQUEST, mode: "illustrate" as const, message: MAKE_IT_SELL.request, attachments: ["/run/screen.webp"] };
    for (const change of [
      { message: MAKE_IT_SELL.request + "\n\nBuild this selected concept now." },
      { message: "Use my existing illustrations" },
      { attachments: [] },
      { context: { ...REQUEST.context, skillPath: null } },
      { mode: "critic" as const }, { mode: "concepts" as const }, { mode: "edit" as const },
    ]) {
      expect(codexAdapter.args({ ...request, ...change }).join("\n")).not.toContain("Use the assigned art direction:");
    }
  });

  it("reports direct file edits by path", () => {
    expect(codexAdapter.normalizer().line(JSON.stringify({
      type: "item.completed",
      item: { id: "item_9", type: "file_change", changes: [{ path: "/project/app-store-screenshots.json", kind: "update" }], status: "completed" },
    }))).toEqual([{ type: "tool-use", tool: "file_change", command: null, path: "/project/app-store-screenshots.json" }]);
  });

  it("reads the reset time of a usage limit and classifies a failed turn or exit by the last error", async () => {
    expect((await normalize("codex-stream-usage-limit.ndjson"))[0])
      .toMatchObject({ type: "error", code: "usage-limit", resets: "3:15 PM" });

    const quota = JSON.stringify({ type: "error", message: "Quota exceeded. Check your plan and billing details." });
    const failed = [
      { type: "error", code: "usage-limit", message: expect.any(String), resets: null },
      { type: "done", status: "failed", summary: null, durationMs: null },
    ];
    const turnFailed = codexAdapter.normalizer();
    turnFailed.line(quota);
    expect(turnFailed.line(JSON.stringify({ type: "turn.failed" }))).toEqual(failed);
    const exited = codexAdapter.normalizer();
    exited.line(quota);
    expect(exited.end({ code: 1, stderr: "" })).toEqual(failed);
    expect(codexAdapter.normalizer().end({ code: 1, stderr: "Error: ChatGPT login is required" }))
      .toMatchObject([{ type: "error", code: "not-authorized" }, { type: "done", status: "failed" }]);
  });

  it("reports a plan without Codex as a failure that names the plan, not a usage limit", () => {
    expect(codexAdapter.normalizer().line(JSON.stringify({
      type: "turn.failed",
      error: { message: "To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus." },
    }))).toEqual([
      { type: "error", code: "failed", message: expect.stringMatching(/plan does not include Codex/), resets: null },
      { type: "done", status: "failed", summary: null, durationMs: null },
    ]);
    expect(codexAdapter.normalizer().end({
      code: 1, stderr: "You\u2019ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again later.",
    })[0]).toMatchObject({ code: "usage-limit" });
  });

  it("escapes the instructions as a TOML basic string", () => {
    expect(tomlString("a\u007fb\uD800c\uDC00d\uD83D\uDE00\n\""))
      .toBe('"a\\u007Fb\uFFFDc\uFFFDd\uD83D\uDE00\\n\\""');
  });

  it("keeps the sandbox and approvals non-interactive and reads the message from stdin", () => {
    const args = codexAdapter.args(REQUEST);
    const overrides = args.filter((_, index) => args[index - 1] === "-c");

    expect(args.slice(0, 2)).toEqual(["exec", "--json"]);
    expect(overrides).toEqual(expect.arrayContaining([
      'default_permissions="studio"',
      'permissions.studio.extends=":workspace"',
      'permissions.studio.filesystem={"/data dir/store\\"keys"="none","/user/store-keys"="none"}',
    ]));
    // `--sandbox` would silently override the profile above.
    expect(args).not.toContain("--sandbox");
    expect(args).toEqual(expect.arrayContaining(["--ignore-user-config", "--ignore-rules", "--skip-git-repo-check"]));
    expect(args.join(" ")).not.toMatch(/dangerously|danger-full-access|--add-dir|--yolo/);
    expect(args).not.toContain(REQUEST.message);
    expect(overrides).toEqual(expect.arrayContaining([
      'approval_policy="never"', 'web_search="disabled"', 'cli_auth_credentials_store="keyring"',
      "project_doc_max_bytes=0",
    ]));
    expect(args.filter((_, index) => args[index - 1] === "--disable"))
      .toEqual(expect.arrayContaining(["apps", "plugins", "browser_use", "computer_use", "hooks"]));
    const instructions = overrides.find((override) => override.startsWith("developer_instructions="));
    expect(JSON.parse(instructions!.slice("developer_instructions=".length))).toContain("/app/cli/project-agent-guide.md");
    expect(args.at(-1)).toBe("-");
  });

  it("pins the MXC sandbox on Windows, which enforces the closed folders or refuses to start", () => {
    const windows = codexAdapter.args(REQUEST, "win32");
    const overrides = windows.filter((_, index) => windows[index - 1] === "-c");
    expect(overrides).toContain('windows.sandbox="mxc"');
    expect(overrides).toEqual(expect.arrayContaining([
      'default_permissions="studio"', 'permissions.studio.extends=":workspace"', 'approval_policy="never"',
    ]));
    expect(windows).not.toContain("--sandbox");
    expect(windows.at(-1)).toBe("-");
    // Elsewhere the setting would be meaningless, so it is not passed.
    expect(codexAdapter.args(REQUEST, "linux").join(" ")).not.toContain("windows.sandbox");
    expect(codexAdapter.args(REQUEST, "darwin").join(" ")).not.toContain("windows.sandbox");
  });

  it("closes Windows store-key folders by their drive paths as TOML strings", () => {
    const args = codexAdapter.args({
      ...REQUEST, context: { ...REQUEST.context, storeCredentialsDirs: ["C:\\Users\\Ann\\.screenshot-studio\\store-keys"] },
    }, "win32");
    expect(args).toContain('permissions.studio.filesystem={"C:\\\\Users\\\\Ann\\\\.screenshot-studio\\\\store-keys"="none"}');
  });

  it("attaches each image with its own --image flag and keeps the stdin marker last", () => {
    const files = ["/tmp/runs/1/run-a/1.png", "/tmp/runs/1/run-a/2.webp"];
    const args = codexAdapter.args({ ...REQUEST, attachments: files });

    expect(args.filter((_, index) => args[index - 1] === "--image")).toEqual(files);
    expect(args.at(-1)).toBe("-");
    expect(args[args.lastIndexOf("--image") + 2]).toMatch(/^--/);
    expect(args).not.toContain("--add-dir");
    // `--image` shows the pixels but not the path that `asset import` needs.
    const instructions = args.find((arg) => arg.startsWith("developer_instructions="))!;
    expect(JSON.parse(instructions.slice("developer_instructions=".length)))
      .toContain(`${files.join("\n")}\nThey are reference context.`);
    expect(codexAdapter.args(REQUEST)).not.toContain("--image");
    expect(codexAdapter.args(REQUEST).join(" ")).not.toContain("asset import");
  });
});
