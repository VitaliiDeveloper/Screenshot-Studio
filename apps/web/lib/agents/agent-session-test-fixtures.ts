// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { access, chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { AgentRunError, startAgentRun, type AgentEvent, type AgentRun } from "./agent-session.server.js";

export const PROJECT = {
  meta: { name: "Agents", schemaVersion: 1 },
  fonts: [],
  preferredExportLayoutId: "primary",
  layouts: [{
    id: "primary", name: "Primary", mode: "isolated",
    screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#000000" }, elements: [],
    }],
  }],
};
export const CHANGED_PROJECT = { ...PROJECT, meta: { ...PROJECT.meta, name: "Agents DE" } };
export const NO_OTHER_FILES = { files: [], count: 0 };
export const ACCEPTED = {
  type: "result", status: "accepted", reason: null, changed: false, changedScreens: [], revision: expect.any(String),
  otherFiles: NO_OTHER_FILES,
};

// The fake `claude` answers the registry probes like a signed-in subscription and, for `-p`, records
// its argv, cwd, env and stdin before running the scenario. PATH holds only the fake directory.
export const SUCCESS_FIXTURE = fileURLToPath(new URL("./fixtures/claude-stream-success.ndjson", import.meta.url));
export const CODEX_SUCCESS_FIXTURE = fileURLToPath(new URL("./fixtures/codex-stream-success.ndjson", import.meta.url));

/** Per-test folders: `root` holds the fake CLI's records, `binDir` the fake CLIs, `projectDir` the project. */
export const sandbox = { root: "", binDir: "", projectDir: "" };

/**
 * Timeout for tests that spawn a fake agent CLI as a real child process and wait for it to exit:
 * quick idle, but several seconds under full-suite load. These suites are POSIX-only.
 */
export const CHILD_PROCESS_TIMEOUT_MS = 20_000;

/** Gives every test in the calling file a fresh sandbox and removes it afterwards. */
export function setUpAgentSessionSandbox(): void {
  beforeEach(async () => {
    sandbox.root = await makeTempRoot("agent-session-");
    // A run creates the store key folders of both data roots, which must not land in the real home or checkout.
    vi.stubEnv("HOME", join(sandbox.root, "home"));
    vi.stubEnv("XDG_DATA_HOME", join(sandbox.root, "home", "data"));
    vi.stubEnv("SCREENSHOT_STUDIO_DATA_ROOT", join(sandbox.root, "app-data"));
    sandbox.binDir = join(sandbox.root, "bin");
    sandbox.projectDir = join(sandbox.root, "project");
    await mkdir(sandbox.binDir);
    await mkdir(sandbox.projectDir);
    await writeFile(join(sandbox.projectDir, "AGENTS.md"), "# Project guide\n");
    await writeFile(join(sandbox.projectDir, "app-store-screenshots.json"), JSON.stringify(PROJECT));
    await writeFile(join(sandbox.root, "changed.json"), JSON.stringify(CHANGED_PROJECT));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await removeTempRoots();
  });
}

export async function writeFake(name: string, body: string): Promise<void> {
  const path = join(sandbox.binDir, name);
  await writeFile(path, `#!/bin/sh\n${body}\n`);
  await chmod(path, 0o755);
}

export function fakeClaude(
  scenario: string,
  auth = `echo '{"loggedIn":true,"authMethod":"claude.ai"}'`,
  version = "echo '2.1.296 (Claude Code)'",
): Promise<void> {
  return writeFake("claude", `case "$1" in
  --version) ${version} ;;
  --help) echo '  --bare    Minimal mode' ;;
  auth) ${auth} ;;
  *)
    printf '%s\\n' "$@" > '${sandbox.root}/argv'
    pwd -P > '${sandbox.root}/cwd'
    /usr/bin/env > '${sandbox.root}/env'
    /bin/cat > '${sandbox.root}/stdin'
    ${scenario} ;;
esac`);
}

/** `layers` are the config layers the fake app server reports beside the run's own overrides. */
export function fakeCodex(scenario: string, layers: unknown[] = []): Promise<void> {
  const config = JSON.stringify({ id: 2, result: {
    config: { default_permissions: "studio", approval_policy: "never", features: { hooks: false, plugins: false, apps: false } },
    layers,
  } });
  return writeFake("codex", `case "$1" in
  --version) echo 'codex-cli 0.166.0' ;;
  app-server)
    echo '${config}'
    echo '{"id":3,"result":{"requirements":null}}'
    exec /bin/sleep 5 ;;
  login)
    printf '%s\\n' "$@" > '${sandbox.root}/login-argv'
    echo 'Logged in using ChatGPT' >&2 ;;
  *)
    printf '%s\\n' "$@" > '${sandbox.root}/argv'
    pwd -P > '${sandbox.root}/cwd'
    /usr/bin/env > '${sandbox.root}/env'
    /bin/cat > '${sandbox.root}/stdin'
    ${scenario} ;;
esac`);
}

// No `exec`: the orphaned sleep only dies if the whole process group is killed.
export function hang(): string {
  return `/bin/sleep 30 & echo $! > '${sandbox.root}/sleep.pid'; wait`;
}

export function claudeManagedSandbox(): { managedDir: string; preferencesDir: string } {
  return { managedDir: join(sandbox.root, "managed"), preferencesDir: join(sandbox.root, "preferences") };
}

export function start(overrides: Partial<Parameters<typeof startAgentRun>[0]> = {}): Promise<AgentRun> {
  return startAgentRun({
    agentId: "claude-code",
    projectDir: sandbox.projectDir,
    message: "--bare Add German",
    model: "claude-sonnet-5-5",
    // Empty by default, so the machine's own administrator settings never reach a test.
    claudeManagedPaths: claudeManagedSandbox(),
    env: {
      NODE_ENV: "test", PATH: sandbox.binDir, ANTHROPIC_API_KEY: "sk-ant-should-be-stripped", HOME: sandbox.root,
      GOOGLE_PLAY_SERVICE_ACCOUNT_PATH: "/keys/play.json",
    },
    ...overrides,
  });
}

export async function collect(run: AgentRun): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  const reader = run.events.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) events.push(next.value);
  return events;
}

export async function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false);
}

export async function processGone(pidFile: string): Promise<boolean> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await exists(pidFile)) {
      try {
        process.kill(Number((await readFile(pidFile, "utf8")).trim()), 0);
      } catch {
        return true;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

export async function rejection(promise: Promise<unknown>): Promise<AgentRunError> {
  const error = await promise.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(AgentRunError);
  return error as AgentRunError;
}
