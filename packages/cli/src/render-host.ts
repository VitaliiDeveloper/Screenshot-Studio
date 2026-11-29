// SPDX-License-Identifier: Apache-2.0
import { resolve } from "node:path";
import { getLayout, type Project } from "@screenshot-studio/core/model";
import {
  ProjectPathError,
  readIdentifiedProjectSnapshot,
  resolveExistingProjectPath,
} from "@screenshot-studio/core/storage";

/**
 * Framework-free `/render` host (docs/architecture.md §3). The editor's Next route and any other
 * host return this exact document, and it loads the one shared render page bundle
 * (`render-page.ts`), so every host paints through the same browser code.
 *
 * The project is read from disk by path (`?project=`) with the same core loader the CLI uses.
 * Arbitrary local file read is acceptable only from a loopback Host: a DNS-rebound origin must not
 * read error snippets of local files or trigger project stage recovery.
 */

/** URL path every host serves the shared render page bundle from. */
export const RENDER_PAGE_SCRIPT_PATH = "/render-page.js";

/** What the server hands the render page; the project is already validated by core. */
export interface RenderInput {
  project: Project;
  layoutId: string;
  screenId: string;
  projectPath: string;
}

export type RenderHostErrorKind =
  | "non-loopback"
  | "missing-project"
  | "read-failed"
  | "invalid-project"
  | "revision-mismatch"
  | "invalid-layout";

const ERROR_STATUS: Record<RenderHostErrorKind, number> = {
  "non-loopback": 403,
  "missing-project": 400,
  "read-failed": 404,
  "invalid-project": 422,
  "revision-mismatch": 409,
  "invalid-layout": 422,
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** DNS rebinding reaches the loopback server under a foreign Host; local-only routes reject it. */
export function isLoopbackHost(host: string | null): boolean {
  try {
    return host !== null && LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

/** JSON that cannot end its `<script>` element or break a JavaScript line. */
function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replaceAll(LINE_SEPARATOR, "\\" + "u2028")
    .replaceAll(PARAGRAPH_SEPARATOR, "\\" + "u2029");
}

function htmlDocument(body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Screenshot Studio render</title>
<style>body{margin:0}</style>
</head>
<body>${body}</body>
</html>
`;
}

function htmlResponse(body: string, status: number): Response {
  return new Response(htmlDocument(body), {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

function hostError(kind: RenderHostErrorKind, message: string): Response {
  return htmlResponse(`<main data-render-error="${kind}">${escapeHtml(message)}</main>`, ERROR_STATUS[kind]);
}

/** Answer one `GET /render?project=&layout=&screen=&revision=` request. */
export async function renderDocument(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (!isLoopbackHost(request.headers.get("host") ?? url.host)) {
    return hostError("non-loopback", "Render is only available from localhost");
  }
  const projectPath = url.searchParams.get("project");
  if (!projectPath) return hostError("missing-project", "Missing ?project= path");

  let canonicalProjectPath: string;
  try {
    canonicalProjectPath = await resolveExistingProjectPath(resolve(projectPath));
  } catch (error) {
    return hostError("read-failed", `Cannot read project: ${(error as Error).message}`);
  }

  let snapshot;
  try {
    snapshot = await readIdentifiedProjectSnapshot(canonicalProjectPath);
  } catch (error) {
    return hostError(error instanceof ProjectPathError ? "read-failed" : "invalid-project", (error as Error).message);
  }

  const revision = url.searchParams.get("revision");
  if (revision !== null && snapshot.revision !== revision) {
    return hostError("revision-mismatch", "Project revision changed before render");
  }

  const project = snapshot.project;
  let layout;
  try {
    layout = getLayout(project, url.searchParams.get("layout") ?? project.preferredExportLayoutId);
  } catch (error) {
    return hostError("invalid-layout", (error as Error).message);
  }

  const input: RenderInput = {
    project,
    layoutId: layout.id,
    screenId: url.searchParams.get("screen") ?? layout.screens[0]!.id,
    projectPath: canonicalProjectPath,
  };
  return htmlResponse(
    `<div data-render-stage></div>
<script type="application/json" id="render-input">${scriptSafeJson(input)}</script>
<script src="${RENDER_PAGE_SCRIPT_PATH}"></script>`,
    200,
  );
}
