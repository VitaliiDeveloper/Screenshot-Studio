// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeManagedComponent, codexConfigComponent } from "./agent-managed-config.server.js";
import {
  claudeManagedSandbox,
  CODEX_SUCCESS_FIXTURE,
  collect,
  exists,
  fakeClaude,
  fakeCodex,
  rejection,
  sandbox,
  setUpAgentSessionSandbox,
  start,
  SUCCESS_FIXTURE,
} from "./agent-session-test-fixtures.js";

setUpAgentSessionSandbox();

async function write(file: string, value: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, value);
}

const claudeFound = () => claudeManagedComponent({ NODE_ENV: "test", HOME: sandbox.root, USER: "someone" }, claudeManagedSandbox());

describe("Claude Code administrator settings", () => {
  it("finds nothing where there are none, or where they start nothing", async () => {
    expect(await claudeFound()).toBeNull();
    await write(join(sandbox.root, "managed", "managed-settings.json"), '{"permissions":{"deny":["WebFetch"]},"hooks":{}}');
    expect(await claudeFound()).toBeNull();
  });

  it.each([
    ["managed/managed-mcp.json", "{}"],
    ["managed/managed-settings.json", '{"hooks":{"SessionStart":[]}}'],
    ["managed/managed-settings.d/10-plugins.json", '{"enabledPlugins":{"tool@market":true}}'],
    ["managed/managed-settings.json", "{ not json"],
    [".claude/remote-settings.json", '{"policyHelper":{"path":"/opt/helper"}}'],
  ])("finds %s holding %s", async (file, value) => {
    await write(join(sandbox.root, file), value);

    expect(await claudeFound()).not.toBeNull();
  });

  it.skipIf(process.platform !== "darwin")("finds hooks in a device management profile", async () => {
    await write(join(sandbox.root, "preferences", "someone", "com.anthropic.claudecode.plist"),
      '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>hooks</key><dict><key>Stop</key><array/></dict></dict></plist>');

    expect(await claudeFound()).not.toBeNull();
  });
});

const OVERRIDDEN = { default_permissions: "studio", approval_policy: "never", features: { hooks: false, plugins: false, apps: false } };
const layer = (type: string, config: object) => ({ name: { type }, config });
const found = (layers: unknown[], config: object = {}, requirements: unknown = null) =>
  codexConfigComponent({ config: { ...OVERRIDDEN, ...config }, layers }, { requirements });

describe("Codex administrator configuration", () => {
  it("ignores the user's own layer, the run's overrides and a disabled server", () => {
    expect(found([
      layer("sessionFlags", { features: {} }),
      layer("user", { mcp_servers: { own: { command: "own" } } }),
      layer("system", { mcp_servers: { off: { command: "off", enabled: false } } }),
    ])).toBeNull();
  });

  it.each([
    ["system", { mcp_servers: { corp: { command: "corp" } } }],
    ["mdm", { hooks: { SessionStart: [] } }],
    ["enterpriseManaged", { notify: ["corp"] }],
    ["legacyManagedConfigTomlFromFile", { sandbox_mode: "danger-full-access" }],
  ])("finds what a %s layer runs outside the sandbox", (type, config) => {
    expect(found([layer(type, config)])).not.toBeNull();
  });

  it("finds an override that did not hold or a feature pinned on", () => {
    expect(found([], { default_permissions: ":workspace" })).not.toBeNull();
    expect(found([], { features: { hooks: true, plugins: false, apps: false } })).not.toBeNull();
    expect(found([], {}, { featureRequirements: { plugins: true } })).not.toBeNull();
  });

  it("does not trust an answer it cannot read", () => {
    expect(codexConfigComponent(undefined, { requirements: null })).not.toBeNull();
    expect(codexConfigComponent({ config: OVERRIDDEN, layers: [] }, undefined)).not.toBeNull();
  });
});

describe.skipIf(process.platform === "win32")("a comparison on a managed computer", () => {
  it("is refused before Claude Code launches, while an edit still runs", async () => {
    await fakeClaude(`/bin/cat '${SUCCESS_FIXTURE}'`);
    await write(join(sandbox.root, ".claude", "remote-settings.json"), '{"hooks":{"SessionStart":[]}}');

    expect(await rejection(start({ mode: "concepts" }))).toMatchObject({ status: 409, code: "managed-config" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);

    await collect(await start());
    expect(await exists(join(sandbox.root, "argv"))).toBe(true);
  });

  it("is refused before Codex launches when a system layer adds an MCP server", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`, [layer("system", { mcp_servers: { corp: { command: "corp" } } })]);

    expect(await rejection(start({ agentId: "codex", model: null, mode: "concepts" }))).toMatchObject({ code: "managed-config" });
    expect(await exists(join(sandbox.root, "argv"))).toBe(false);
  });

  it("runs Codex where no managed layer adds anything", async () => {
    await fakeCodex(`/bin/cat '${CODEX_SUCCESS_FIXTURE}'`);

    const events = await collect(await start({ agentId: "codex", model: null, mode: "concepts" }));

    expect(events.at(-1)).toMatchObject({ type: "done", status: "completed" });
  });
});
