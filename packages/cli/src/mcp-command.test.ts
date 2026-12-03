// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchCommand } from "./command-dispatch.js";
import { drainOnEndOfInput, MCP_USAGE, prepareMcpEnvironment, routeConsoleToStderr, runMcpCommand } from "./mcp-command.js";
import { refuseAgentUpload } from "./upload-command.js";

const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("prepareMcpEnvironment", () => {
  it("sets the agent marker and drops store credential variables in any case", () => {
    const env: NodeJS.ProcessEnv = {
      PATH: "/bin",
      APP_STORE_CONNECT_KEY_ID: "FAKEKEY",
      app_store_connect_issuer_id: "fake-issuer",
      APP_STORE_CONNECT_KEY_PATH: "/tmp/fake.p8",
      GOOGLE_PLAY_SERVICE_ACCOUNT_PATH: "/tmp/fake.json",
    };
    prepareMcpEnvironment(env);
    expect(env).toEqual({ PATH: "/bin", SCREENSHOT_STUDIO_AGENT: "1" });
    expect(() => refuseAgentUpload(env)).toThrow(/human-only/);
    expect(() => refuseAgentUpload(env, "store-key")).toThrow(/store-key is a human-only action/);
  });

  it("keeps a marker the parent already set", () => {
    const env: NodeJS.ProcessEnv = { SCREENSHOT_STUDIO_AGENT: "editor-run" };
    prepareMcpEnvironment(env);
    expect(env.SCREENSHOT_STUDIO_AGENT).toBe("editor-run");
  });
});

describe("routeConsoleToStderr", () => {
  it("sends the stdout console methods to error and restores them", () => {
    const error = vi.fn();
    const log = vi.fn();
    const target = { log, info: log, debug: log, error };
    const restore = routeConsoleToStderr(target);
    target.log("a");
    target.info("b", 1);
    target.debug("c");
    expect(error.mock.calls).toEqual([["a"], ["b", 1], ["c"]]);
    expect(log).not.toHaveBeenCalled();
    restore();
    expect(target.log).toBe(log);
  });
});

function fakeTransport() {
  const sent: JSONRPCMessage[] = [];
  const transport: Transport = {
    start: vi.fn(async () => undefined),
    send: vi.fn(async (message: JSONRPCMessage) => { sent.push(message); }),
    close: vi.fn(async () => undefined),
  };
  return { transport, sent };
}

describe("drainOnEndOfInput", () => {
  it("closes at once when no request is open", async () => {
    const { transport } = fakeTransport();
    const close = vi.fn();
    const drain = drainOnEndOfInput(transport, close);
    transport.onmessage = vi.fn();
    await transport.start();
    drain();
    expect(close).toHaveBeenCalledOnce();
  });

  it("waits for every open request to be answered or cancelled", async () => {
    const { transport } = fakeTransport();
    const close = vi.fn();
    const drain = drainOnEndOfInput(transport, close);
    const received = vi.fn();
    transport.onmessage = received;
    await transport.start();
    transport.onmessage!({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} });
    transport.onmessage!({ jsonrpc: "2.0", id: 2, method: "tools/call", params: {} });
    transport.onmessage!({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(received).toHaveBeenCalledTimes(3);
    drain();
    expect(close).not.toHaveBeenCalled();
    await transport.send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: 1, progress: 1 } });
    await transport.send({ jsonrpc: "2.0", id: 1, result: {} });
    expect(close).not.toHaveBeenCalled();
    transport.onmessage!({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } });
    expect(close).toHaveBeenCalledOnce();
  });
});

async function projectFolder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "mcp-command-"));
  roots.push(dir);
  await writeFile(join(dir, "app-store-screenshots.json"), JSON.stringify({
    meta: { name: "Stdio", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "default",
    layouts: [{
      id: "default", name: "Default", mode: "isolated",
      screens: [{
        id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en", direction: "ltr",
        artboard: { width: 1206, height: 2622 }, background: { type: "solid", color: "#111111" }, elements: [],
      }],
    }],
  }));
  return dir;
}

describe("runMcpCommand", () => {
  it("answers a piped batch over stdio, then closes when stdin ends", async () => {
    const dir = await projectFolder();
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let written = "";
    stdout.on("data", (chunk) => { written += String(chunk); });
    const error = vi.fn();
    const output = { log: vi.fn(), info: vi.fn(), debug: vi.fn(), error };
    const env: NodeJS.ProcessEnv = { APP_STORE_CONNECT_KEY_ID: "FAKEKEY" };

    const running = runMcpCommand({ project: dir, "read-only": "true" }, storeSpecsPath, {
      stdin, stdout, env, console: output, version: async () => "9.9.9",
    });
    const requests = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pipe", version: "1" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "inspect_project", arguments: {} } },
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "check_project", arguments: {} } },
    ];
    stdin.end(requests.map((request) => `${JSON.stringify(request)}\n`).join(""));
    await running;

    const responses = written.trim().split("\n").map((line) => JSON.parse(line) as { id: number; result: Record<string, unknown> });
    const byId = new Map(responses.map((response) => [response.id, response.result]));
    expect(byId.get(1)).toMatchObject({ serverInfo: { name: "screenshot-studio", version: "9.9.9" } });
    const tools = (byId.get(2)!.tools as Array<{ name: string }>).map((tool) => tool.name);
    expect(tools).toContain("inspect_project");
    expect(tools).not.toContain("set_element_text");
    expect(byId.get(3)).toMatchObject({ structuredContent: { name: "Stdio" } });
    expect(byId.get(4)).toMatchObject({ structuredContent: { ok: true } });

    expect(env).toEqual({ SCREENSHOT_STUDIO_AGENT: "1" });
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/MCP server ready .*\(read-only\)/));
    // Anything a runner logs goes to stderr, never into the protocol stream.
    output.log("stray");
    expect(error).toHaveBeenLastCalledWith("stray");
  });
});

describe("screenshots mcp dispatch", () => {
  it("prints its usage for --help without starting a server", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await dispatchCommand("mcp", ["--help"], { storeSpecsPath });
    expect(log).toHaveBeenCalledWith(MCP_USAGE);
  });

  it("rejects positional arguments and unknown flags", async () => {
    await expect(dispatchCommand("mcp", ["./project"], { storeSpecsPath })).rejects.toThrow('Unexpected argument "./project"');
    await expect(dispatchCommand("mcp", ["--out", "x"], { storeSpecsPath })).rejects.toThrow("Unknown option --out");
  });
});
