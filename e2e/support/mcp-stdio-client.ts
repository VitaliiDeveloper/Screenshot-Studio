// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ChildProcessWithoutNullStreams } from "node:child_process";

type JsonRpcResponse = { id?: number; result?: unknown; error?: unknown };

/** A minimal newline-delimited JSON-RPC client for an MCP server on the child's stdio. */
export function startMcpClient(server: ChildProcessWithoutNullStreams) {
  let stderr = "";
  let buffered = "";
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const exited = new Promise<void>((resolveExit) => server.once("exit", () => resolveExit()));

  server.stderr.on("data", (chunk) => { stderr += String(chunk); });
  server.stdout.on("data", (chunk) => {
    buffered += String(chunk);
    for (let end = buffered.indexOf("\n"); end >= 0; end = buffered.indexOf("\n")) {
      const line = buffered.slice(0, end).trim();
      buffered = buffered.slice(end + 1);
      if (!line) continue;
      const message = JSON.parse(line) as JsonRpcResponse;
      const waiter = message.id === undefined ? undefined : pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id!);
      if (message.error) waiter.reject(new Error(`MCP error: ${JSON.stringify(message.error)}`));
      else waiter.resolve(message.result);
    }
  });
  server.once("exit", (code, signal) => {
    for (const waiter of pending.values()) {
      waiter.reject(new Error(`MCP server exited (${code ?? signal}) before answering:\n${stderr}`));
    }
    pending.clear();
  });

  const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

  return {
    request(method: string, params: object): Promise<unknown> {
      const id = nextId++;
      return new Promise((resolveRequest, rejectRequest) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          rejectRequest(new Error(`MCP ${method} timed out:\n${stderr}`));
        }, 60_000);
        pending.set(id, {
          resolve: (value) => { clearTimeout(timer); resolveRequest(value); },
          reject: (error) => { clearTimeout(timer); rejectRequest(new Error(`MCP ${method}: ${error.message}`)); },
        });
        send({ id, method, params });
      });
    },
    notify(method: string) {
      send({ method });
    },
    // Closing stdin ends a stdio MCP server; kill it only if it does not exit on its own.
    async close() {
      if (server.exitCode !== null || server.signalCode !== null) return;
      server.stdin.end();
      const timer = setTimeout(() => server.kill(), 10_000);
      await exited;
      clearTimeout(timer);
    },
  };
}
