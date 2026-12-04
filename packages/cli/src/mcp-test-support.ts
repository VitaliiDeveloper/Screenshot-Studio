// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListRootsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import sharp from "sharp";
import { createMcpServer, type McpServerOptions } from "./mcp-server.js";

/** Shared fixtures for the MCP server tests, which drive the server through the SDK's in-memory transport. */

export const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));

const roots: string[] = [];
const closers: Array<() => Promise<void>> = [];

/** Closes every connected client and server and removes every temporary folder; call it in `afterEach`. */
export async function cleanupMcpTests(): Promise<void> {
  await Promise.all(closers.splice(0).map((close) => close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
}

export async function tempFolder(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

const base = { rotation: 0, opacity: 1, locked: false, visible: true };
export const text = (id: string, content: string) => ({
  id, type: "text", ...base, x: 0, y: 0, width: 600, height: 120, content,
  fontFamily: "Screenshot Studio Sans", size: 48, weight: 400, lineHeight: 1.2, letterSpacing: 0,
  align: "left", color: "#FFFFFF",
});

export function screen(
  id: string,
  locale: string,
  elements: unknown[] = [text("title", "Track every run"), text("subtitle", "Every mile")],
  name = id,
) {
  return {
    id, name, platform: "apple", device: "iphone", locale, direction: "ltr",
    artboard: { width: 1206, height: 2622 }, background: { type: "solid", color: "#111111" }, elements,
  };
}

export const SHOT = { id: "shot", type: "screenshot", ...base, x: 0, y: 300, width: 600, height: 1200, assetUrl: "assets/shot.png", fit: "cover", cornerRadius: 0 };

export async function pngBytes(width = 4, height = 8): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#FFFFFF" } }).png().toBuffer();
}

export async function projectFolder(layouts: unknown[] = [{ id: "default", name: "Default", mode: "isolated", screens: [screen("hero", "en")] }]) {
  const dir = await tempFolder("mcp-server-");
  await mkdir(join(dir, "assets"));
  await writeFile(join(dir, "assets", "shot.png"), await pngBytes());
  const projectPath = join(dir, "app-store-screenshots.json");
  await writeFile(projectPath, `${JSON.stringify({
    meta: { name: "MCP", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: (layouts[0] as { id: string }).id,
    layouts,
  })}\n`);
  return { dir, projectPath };
}

export interface ConnectOptions extends Partial<McpServerOptions> {
  /** Folders the client declares as its MCP roots; without it the client has no roots capability. */
  clientRoots?: string[];
}

export async function connect({ clientRoots, ...options }: ConnectOptions = {}) {
  const server = createMcpServer({ storeSpecsPath, version: "0.0.0-test", env: {}, ...options });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "mcp-server-test", version: "1.0.0" }, clientRoots ? { capabilities: { roots: {} } } : {});
  if (clientRoots) {
    client.setRequestHandler(ListRootsRequestSchema, async () => ({
      roots: clientRoots.map((folder) => ({ uri: pathToFileURL(folder).href, name: folder })),
    }));
  }
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  closers.push(async () => {
    await client.close();
    await server.close();
  });
  return client;
}

export async function call(client: Client, name: string, args: Record<string, unknown> = {}): Promise<CallToolResult> {
  return await client.callTool({ name, arguments: args }) as CallToolResult;
}

export function textOf(result: CallToolResult, index = 0): string {
  const part = result.content[index];
  if (part?.type !== "text") throw new Error("expected a text result");
  return part.text;
}

export async function saved(projectPath: string) {
  return JSON.parse(await readFile(projectPath, "utf8"));
}
