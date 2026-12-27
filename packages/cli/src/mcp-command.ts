// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { createMcpServer, type McpServerOptions } from "./mcp-server.js";
import { withoutStoreCredentials } from "./store-credential-env.js";
import { readOwnVersion } from "./update-check.js";
import { AGENT_MARKER_ENV } from "./upload-command.js";

export const MCP_USAGE = [
  "Usage: screenshots mcp [--project <file-or-folder>] [--store-specs <path>] [--read-only]",
  "",
  "Your MCP client starts this stdio server to inspect, check, export, edit, and localize an existing",
  "project. It uses the same validated, locked writes as the CLI. Upload and store keys are not exposed.",
  "",
  "  --project    pin every tool to this project; otherwise each tool takes a project argument and",
  "               defaults to the folder the client starts the server in",
  "  --read-only  register only tools that never write (no edits, imports, or exports)",
  "",
  "Register screenshots with the argument mcp in your client. Verify with inspect_project.",
  "Setup for Codex, Claude, Antigravity, Grok and other clients:",
  "https://github.com/VitaliiDeveloper/Screenshot-Studio/blob/main/docs/mcp.md",
].join("\n");

/**
 * The server runs for an agent, so it carries the agent marker that makes `upload` and `store-key`
 * refuse, and drops store credential variables so neither its render host nor Chromium inherits them.
 * Mutates `env` in place, because child processes and the in-process guards read `process.env`.
 */
export function prepareMcpEnvironment(env: NodeJS.ProcessEnv): void {
  const kept = withoutStoreCredentials(env);
  for (const name of Object.keys(env)) {
    if (!Object.hasOwn(kept, name)) delete env[name];
  }
  if (env[AGENT_MARKER_ENV] === undefined) env[AGENT_MARKER_ENV] = "1";
}

type ConsoleLike = Pick<Console, "log" | "info" | "debug" | "error">;

/**
 * stdout carries the protocol, so a stray `console.log` from any runner would corrupt it. Routes
 * the stdout console methods to stderr for the life of the server and returns the restore.
 */
export function routeConsoleToStderr(target: ConsoleLike = console): () => void {
  const original = { log: target.log, info: target.info, debug: target.debug };
  const toStderr = (...args: unknown[]) => target.error(...args);
  target.log = toStderr;
  target.info = toStderr;
  target.debug = toStderr;
  return () => Object.assign(target, original);
}

type RequestId = string | number;

function requestId(message: JSONRPCMessage): RequestId | undefined {
  return "id" in message && "method" in message ? message.id : undefined;
}

function responseId(message: JSONRPCMessage): RequestId | undefined {
  return "id" in message && !("method" in message) ? message.id : undefined;
}

/**
 * Returns the end-of-input handler: it closes at once when no request is open, and otherwise after the
 * last open request is answered, so a client that pipes a batch and closes stdin still gets every
 * answer. Must wrap the transport before `connect`, which installs the server's message handler.
 */
export function drainOnEndOfInput(transport: Transport, close: () => void): () => void {
  const open = new Set<RequestId>();
  let draining = false;
  const closeWhenIdle = () => {
    if (draining && open.size === 0) {
      draining = false;
      close();
    }
  };
  const start = transport.start.bind(transport);
  transport.start = async () => {
    const receive = transport.onmessage;
    transport.onmessage = (message, extra) => {
      const id = requestId(message);
      if (id !== undefined) open.add(id);
      // A cancelled request gets no answer.
      if ("method" in message && message.method === "notifications/cancelled") {
        const cancelled = (message.params as { requestId?: RequestId } | undefined)?.requestId;
        if (cancelled !== undefined) open.delete(cancelled);
        closeWhenIdle();
      }
      receive?.(message, extra);
    };
    await start();
  };
  const send = transport.send.bind(transport);
  transport.send = async (message, options) => {
    await send(message, options);
    const id = responseId(message);
    if (id !== undefined) {
      open.delete(id);
      closeWhenIdle();
    }
  };
  return () => {
    draining = true;
    closeWhenIdle();
  };
}

export interface McpCommandDependencies {
  stdin?: Readable;
  stdout?: Writable;
  env?: NodeJS.ProcessEnv;
  console?: ConsoleLike;
  version?: () => Promise<string>;
  server?: McpServerOptions["dependencies"];
}

/** `screenshots mcp`: serves until the client closes stdin or the connection. */
export async function runMcpCommand(
  flags: Record<string, string>,
  storeSpecsPath: string,
  dependencies: McpCommandDependencies = {},
): Promise<void> {
  const env = dependencies.env ?? process.env;
  const stdin = dependencies.stdin ?? process.stdin;
  const stdout = dependencies.stdout ?? process.stdout;
  const output = dependencies.console ?? console;
  prepareMcpEnvironment(env);
  routeConsoleToStderr(output);

  const server = createMcpServer({
    storeSpecsPath: flags["store-specs"] ? resolve(flags["store-specs"]) : storeSpecsPath,
    version: await (dependencies.version ?? readOwnVersion)(),
    project: flags.project,
    readOnly: flags["read-only"] === "true",
    env,
    dependencies: dependencies.server,
  });
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
  });
  const transport = new StdioServerTransport(stdin, stdout);
  const drain = drainOnEndOfInput(transport, () => void server.close());
  // The SDK's stdio transport does not watch for end of input; a client that exits closes stdin.
  stdin.once("end", drain);
  stdin.once("close", drain);
  await server.connect(transport);
  output.error(`Screenshot Studio MCP server ready${flags.project ? ` for ${flags.project}` : ""}${flags["read-only"] ? " (read-only)" : ""}`);
  try {
    await closed;
  } finally {
    stdin.off("end", drain);
    stdin.off("close", drain);
  }
}
