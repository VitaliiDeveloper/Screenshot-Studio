// SPDX-License-Identifier: Apache-2.0
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isLoopbackHost } from "./loopback-host.js";
import { serveProjectAssetPath, withPrivateAssetPolicy } from "./project-asset.js";
import { RENDER_PAGE_SCRIPT_PATH, renderDocument } from "./render-host.js";
import { localHostUrl, type RunningServer } from "./server.js";

/**
 * The CLI's own `/render` host for `export` and `check --render` (docs/architecture.md §3): a
 * loopback `node:http` server that answers only what the shared render page needs — the document,
 * the page bundle, project assets, and the built-in fonts. It serves the same document and bundle
 * as the editor's Next routes, so CLI output never depends on which host rendered it.
 */

// Not `new URL("..", import.meta.url)`: webpack resolves that as a module when the editor bundles the CLI.
const sourceDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(sourceDir, "..");
const packagedScript = join(packageRoot, "runtime", "render-page.js");
const packagedFonts = join(packageRoot, "runtime", "fonts");
const sourceFonts = resolve(packageRoot, "../../apps/web/public/fonts");

const FONT_FILE = /^\/fonts\/([a-z0-9-]+\.(?:ttf|woff2))$/;
const FONT_TYPES: Record<string, string> = { ttf: "font/ttf", woff2: "font/woff2" };

/** Starts whatever hosts `/render` for one CLI command; the editor injects its own origin instead. */
export type StartRenderHost = (port?: number, options?: { storeSpecsPath?: string }) => Promise<RunningServer>;

export interface RenderHostOptions {
  /** Supplies the shared render page bundle; defaults to {@link loadRenderPageScript}. */
  loadScript?: () => Promise<string>;
  /** Directory of the built-in font files; defaults to the packaged or source checkout copy. */
  fontsDir?: string;
}

/**
 * The shared render page bundle: the packaged copy written at pack time, or, in a source checkout,
 * the same `buildRenderPage()` output the editor's webpack loader serves.
 */
export async function loadRenderPageScript(): Promise<string> {
  if (existsSync(packagedScript)) return readFile(packagedScript, "utf8");
  // Computed specifier: the package build must not inline esbuild into dist, and a packaged
  // install always takes the branch above.
  const buildModule = pathToFileURL(join(sourceDir, "render-page-build.mjs")).href;
  const { buildRenderPage } = await import(/* webpackIgnore: true */ buildModule) as typeof import("./render-page-build.mjs");
  return (await buildRenderPage()).code;
}

function defaultFontsDir(): string {
  return existsSync(packagedFonts) ? packagedFonts : sourceFonts;
}

function textResponse(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

function scriptResponse(script: string): Response {
  return new Response(script, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function fontResponse(fontsDir: string, name: string): Promise<Response> {
  const path = join(fontsDir, name);
  try {
    if (!(await stat(path)).isFile()) return textResponse(404, "not found");
    const bytes = await readFile(path);
    return new Response(bytes, {
      headers: { "content-type": FONT_TYPES[name.split(".").pop()!]!, "cache-control": "no-store" },
    });
  } catch (error) {
    // A missing font is a 404; any other read failure surfaces as the server error it is.
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    return textResponse(404, "not found");
  }
}

async function assetResponse(url: URL): Promise<Response> {
  const projectPath = url.searchParams.get("project");
  const relativePath = url.searchParams.get("path");
  if (!projectPath || !relativePath) {
    return withPrivateAssetPolicy(Response.json({ error: "project and path are required" }, { status: 400 }), false);
  }
  return withPrivateAssetPolicy(await serveProjectAssetPath(projectPath, relativePath), false);
}

async function respond(request: Request, script: string, fontsDir: string): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return textResponse(405, "method not allowed");
  // Every route is local-only; a DNS-rebound or Host-less request never reaches project files.
  if (!isLoopbackHost(request.headers.get("host"))) return textResponse(403, "Render host is only available from localhost");
  const url = new URL(request.url);
  if (url.pathname === "/render") return renderDocument(request);
  if (url.pathname === RENDER_PAGE_SCRIPT_PATH) return scriptResponse(script);
  if (url.pathname === "/api/asset") return assetResponse(url);
  const font = FONT_FILE.exec(url.pathname);
  if (font) return fontResponse(fontsDir, font[1]!);
  return textResponse(404, "not found");
}

function toRequest(incoming: IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(name, item);
  }
  return new Request(new URL(incoming.url ?? "/", "http://127.0.0.1"), { method: incoming.method, headers });
}

async function send(response: Response, outgoing: ServerResponse, head: boolean): Promise<void> {
  outgoing.statusCode = response.status;
  response.headers.forEach((value, name) => outgoing.setHeader(name, value));
  outgoing.end(head ? undefined : Buffer.from(await response.arrayBuffer()));
}

/** Start the loopback render host; resolves once it is listening. */
export async function startRenderHost(port?: number, options: RenderHostOptions = {}): Promise<RunningServer> {
  const script = await (options.loadScript ?? loadRenderPageScript)();
  const fontsDir = options.fontsDir ?? defaultFontsDir();
  const server = createServer((incoming, outgoing) => {
    const request = toRequest(incoming);
    respond(request, script, fontsDir)
      .catch((error: unknown) => textResponse(500, error instanceof Error ? error.message : String(error)))
      .then((response) => send(response, outgoing, request.method === "HEAD"))
      .catch(() => outgoing.destroy());
  });

  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port ?? 0, "127.0.0.1", () => {
      server.off("error", reject);
      resolveListen();
    });
  });

  let stopping = false;
  const exited = new Promise<Error>((resolveExit) => {
    server.once("error", (error) => resolveExit(error));
    server.once("close", () => {
      if (!stopping) resolveExit(new Error("Render host closed unexpectedly"));
    });
  });
  return {
    url: localHostUrl((server.address() as AddressInfo).port),
    exited,
    stop: () => new Promise<void>((resolveStop, reject) => {
      stopping = true;
      server.close((error) => (error ? reject(error) : resolveStop()));
      server.closeAllConnections();
    }),
  };
}
