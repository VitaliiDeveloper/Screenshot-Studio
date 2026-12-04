// SPDX-License-Identifier: Apache-2.0
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ProjectAssetExtension } from "@screenshot-studio/core/model";

/**
 * Serves one project asset by project path, with path containment and an extension allowlist. The
 * editor's /api/asset and the CLI render host both answer the shared render page through this.
 */

const ASSET_CACHE_CONTROL = "private, no-store";

/** Same `{ error }` shape and cache policy as the editor's /api error responses. */
function jsonError(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
} satisfies Record<ProjectAssetExtension, string>;

/** A path that does not exist (or runs through a file) is a 404; any other failure is the server's to report. */
function isMissingPath(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

export function withPrivateAssetPolicy(response: Response, varyByCookie: boolean): Response {
  response.headers.set("cache-control", ASSET_CACHE_CONTROL);
  if (varyByCookie) {
    const vary = response.headers.get("vary");
    if (!vary) response.headers.set("vary", "Cookie");
    else if (!vary.split(",").some((value) => value.trim().toLowerCase() === "cookie")) {
      response.headers.set("vary", `${vary}, Cookie`);
    }
  }
  return response;
}

export async function serveProjectAssetPath(
  projectPath: string,
  relativePath: string,
): Promise<Response> {
  if (isAbsolute(relativePath)) {
    return jsonError(400, "path outside project");
  }
  let baseDir: string;
  try {
    baseDir = dirname(await realpath(resolve(projectPath)));
  } catch (error) {
    if (!isMissingPath(error)) throw error;
    return jsonError(404, "project not found");
  }
  const target = resolve(join(baseDir, relativePath));
  const lexical = relative(baseDir, target);
  if (lexical === ".." || lexical.startsWith(`..${sep}`) || isAbsolute(lexical)) {
    return jsonError(400, "path outside project");
  }
  try {
    const canonical = await realpath(target);
    const within = relative(baseDir, canonical);
    if (within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) {
      return jsonError(400, "path outside project");
    }
    const type = CONTENT_TYPES[extname(canonical).toLowerCase()];
    if (!type || !(await stat(canonical)).isFile()) return jsonError(404, "not found");
    const bytes = await readFile(canonical);
    return new Response(bytes, { status: 200, headers: { "content-type": type } });
  } catch (error) {
    if (!isMissingPath(error)) throw error;
    return jsonError(404, "not found");
  }
}
