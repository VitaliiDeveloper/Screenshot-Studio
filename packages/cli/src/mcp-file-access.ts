// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isProjectRelativePath, isSensitiveProjectArchivePath } from "@screenshot-studio/core/model";
import {
  APPLE_IDS_FILE,
  APPLE_KEY_FILE,
  GOOGLE_KEY_FILE,
  MICROSOFT_KEY_FILE,
  realPathOf,
} from "./store-key-files.js";

/**
 * Which files an MCP tool may read or write. The CLI reads any path its user names; an MCP client
 * passes paths an agent chose, so tools that take a file are fenced to the project folder plus the
 * roots the client declared (MCP `roots/list`), with the asset rules the project already enforces:
 * lexical and canonical containment (no `..` or symbolic-link escape), and no hidden, credential-like,
 * or key-like path. Writes go only to project-relative paths.
 */
export interface FileAccessPolicy {
  /** Canonical folder of the project document: always readable, and the only writable root. */
  projectRoot: string;
  /** Further readable folders: the file roots the client declared. */
  readRoots: string[];
  /** The per-user store-key folder, never readable whatever the roots say. */
  storeKeyFolder: string;
}

const STORE_KEY_FILES = new Set([GOOGLE_KEY_FILE, APPLE_IDS_FILE, APPLE_KEY_FILE, MICROSOFT_KEY_FILE]
  .map((name) => name.toLowerCase()));

/** Forward-slash path of `target` inside `root`, `""` for the root itself, or undefined outside it. */
function pathInside(root: string, target: string): string | undefined {
  const path = relative(root, target);
  if (path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path)) return undefined;
  return path.split(sep).join("/");
}

/** The local folders among the client's roots; other schemes, and URLs foreign to this OS, are skipped. */
export function clientRootPaths(roots: ReadonlyArray<{ uri: string }>): string[] {
  return roots.flatMap(({ uri }) => {
    if (!uri.startsWith("file:")) return [];
    try {
      return [fileURLToPath(uri)];
    } catch {
      return [];
    }
  });
}

function notReadable(label: string, input: string, why: string): Error {
  return new Error(`${label} ${why}: ${input}`);
}

/**
 * Resolves a file a tool reads: absolute, or relative to the project folder. Returns its canonical
 * path, so the runner reads the file that was checked rather than following a link again.
 */
export async function resolveReadableFile(policy: FileAccessPolicy, input: string, label: string): Promise<string> {
  const lexical = resolve(policy.projectRoot, input);
  let canonical: string;
  try {
    canonical = await realpath(lexical);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw notReadable(label, input, "not found");
    throw error;
  }
  const keys = await realPathOf(policy.storeKeyFolder);
  if (pathInside(keys, canonical) !== undefined || STORE_KEY_FILES.has(basename(canonical).toLowerCase())) {
    throw notReadable(label, input, "is a store key file, which only a person may use");
  }
  for (const root of [policy.projectRoot, ...policy.readRoots]) {
    const canonicalRoot = await realpath(root).catch(() => undefined);
    if (canonicalRoot === undefined) continue;
    const inside = pathInside(canonicalRoot, canonical);
    const named = pathInside(root, lexical) ?? pathInside(canonicalRoot, lexical);
    if (!inside || named === undefined) continue;
    if (isSensitiveProjectArchivePath(inside) || (named !== "" && isSensitiveProjectArchivePath(named))) {
      throw notReadable(label, input, "has a hidden, credential-like, or key-like path, which MCP tools never read");
    }
    if (!(await stat(canonical)).isFile()) throw notReadable(label, input, "is not a file");
    return canonical;
  }
  const allowed = policy.readRoots.length > 0
    ? "inside the project folder or a root the client shared"
    : "inside the project folder (this client shares no MCP roots)";
  throw notReadable(label, input, `must be ${allowed}`);
}

/**
 * Resolves a file a tool writes: a portable project-relative path whose nearest existing folder is
 * still inside the project once links are resolved. The runner adds its own target rules.
 */
export async function resolveProjectOutput(policy: FileAccessPolicy, output: string, label: string): Promise<string> {
  if (!isProjectRelativePath(output)) {
    throw new Error(`${label} must be a relative path inside the project folder, with forward slashes and no "..": ${output}`);
  }
  if (isSensitiveProjectArchivePath(output)) {
    throw new Error(`${label} must not be a hidden, credential-like, or key-like path: ${output}`);
  }
  const target = join(policy.projectRoot, ...output.split("/"));
  if (!pathInside(await realpath(policy.projectRoot), await realPathOf(target))) {
    throw new Error(`${label} leaves the project folder through a symbolic link: ${output}`);
  }
  return target;
}
