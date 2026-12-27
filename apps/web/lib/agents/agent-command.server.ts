// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { win32 } from "node:path";

/** The environment variables command resolution reads; it never writes them. */
export type CommandEnv = Readonly<Record<string, string | undefined>>;

/** The executable and argv that start an agent CLI, always without a shell. */
export interface AgentCommand {
  command: string;
  args: string[];
}

export type AgentCommandFailure =
  /** No launcher for the binary was found on PATH. */
  | "missing"
  /** A launcher exists, but it is not one the editor can start without a shell. */
  | "unsupported-launcher";

/** The CLI cannot be started without a shell; `reason` says whether it is missing or unstartable. */
export class AgentCommandError extends Error {
  constructor(readonly reason: AgentCommandFailure, message: string) {
    super(message);
    this.name = "AgentCommandError";
  }
}

/** File access the Windows resolver needs; injectable so tests can model a Windows disk anywhere. */
export interface CommandFileSystem {
  isFile(path: string): boolean;
  /** The first `limit` bytes of the file as UTF-8, or null when it cannot be read. */
  readHead(path: string, limit: number): string | null;
}

export const nodeCommandFileSystem: CommandFileSystem = {
  isFile(path) {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  },
  readHead(path, limit) {
    let fd: number | undefined;
    try {
      fd = openSync(path, "r");
      const buffer = Buffer.alloc(limit);
      const length = readSync(fd, buffer, 0, limit, 0);
      return buffer.subarray(0, length).toString("utf8");
    } catch {
      return null;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  },
};

export interface ResolveAgentCommandOptions {
  env: CommandEnv;
  platform?: NodeJS.Platform;
  fs?: CommandFileSystem;
}

// Extensions the resolver can start without cmd.exe: executables directly, batch launchers only as
// recognized package-manager shims. `.ps1`, `.js`, `.vbs` and the like in PATHEXT are never run.
const EXECUTABLE_EXTENSIONS = new Set([".com", ".exe"]);
const BATCH_EXTENSIONS = new Set([".cmd", ".bat"]);
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";
const NODE_SCRIPT_EXTENSIONS = new Set([".js", ".cjs", ".mjs"]);
const SHIM_READ_LIMIT = 16 * 1024;
const SCRIPT_HEAD_LIMIT = 256;
// npm's cmd-shim writes `"%dp0%\<target>"`; pnpm's and Yarn's write `"%~dp0\<target>"`.
const SHIM_TARGET = /"%(?:dp0%|~dp0)\\?([^"%]+)"/gi;

/** Windows environment names are case-insensitive; an exact upper-case key wins over other spellings. */
export function windowsEnvValue(env: CommandEnv, name: string): string | undefined {
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((candidate) => candidate.toUpperCase() === name && env[candidate] !== undefined);
  return key === undefined ? undefined : env[key];
}

/**
 * Absolute PATH entries only. `CreateProcess` and libuv search the working directory before PATH,
 * and a run's working directory is a project that may come from someone else's archive, so a
 * planted `codex.exe` there must never be found; relative and empty entries would do the same.
 */
function searchDirectories(env: CommandEnv): string[] {
  return (windowsEnvValue(env, "PATH") ?? "")
    .split(";")
    .map((entry) => entry.trim().replace(/^"(.*)"$/, "$1"))
    .filter((entry) => entry.length > 0 && isAbsoluteWindowsPath(entry));
}

function isAbsoluteWindowsPath(path: string): boolean {
  // `\dir` is rooted but drive-relative, so it depends on the current drive as `C:dir` does.
  return /^[a-z]:[\\/]/i.test(path) || /^[\\/]{2}[^\\/]/.test(path);
}

function searchExtensions(env: CommandEnv): string[] {
  const listed = (windowsEnvValue(env, "PATHEXT") ?? DEFAULT_PATHEXT)
    .split(";")
    .map((extension) => extension.trim().toLowerCase())
    .filter((extension) => EXECUTABLE_EXTENSIONS.has(extension) || BATCH_EXTENSIONS.has(extension));
  return listed.length > 0 ? [...new Set(listed)] : DEFAULT_PATHEXT.toLowerCase().split(";");
}

/** The first launcher for `name` in PATH order, then PATHEXT order, as cmd.exe would pick it. */
function findOnPath(name: string, env: CommandEnv, fs: CommandFileSystem, extensions: string[]): string | null {
  for (const directory of searchDirectories(env)) {
    for (const extension of extensions) {
      const candidate = win32.join(directory, `${name}${extension}`);
      if (fs.isFile(candidate)) return candidate;
    }
  }
  return null;
}

function unsupported(launcher: string, why: string): AgentCommandError {
  return new AgentCommandError("unsupported-launcher", `${launcher} cannot be started without a shell: ${why}`);
}

/**
 * The program a package-manager `.cmd` shim would run, read from the shim instead of running it.
 * Node refuses to spawn batch files without a shell (CVE-2024-27980), and through cmd.exe every
 * argument would be re-parsed for `&`, `|`, `%` and `^`, and a newline would end the command; so a
 * shim is only ever followed to its target, which then starts without cmd.exe.
 */
export function readShimTarget(shimPath: string, content: string): { target: string; viaNode: boolean } | null {
  const line = content.split(/\r?\n/).reverse().find((candidate) => candidate.includes("%*"));
  if (line === undefined) return null;
  const targets = [...line.matchAll(SHIM_TARGET)]
    .map((match) => match[1]!)
    .filter((target) => !/(?:^|\\)node\.exe$/i.test(target));
  const relative = targets.at(-1);
  if (relative === undefined) return null;
  const target = win32.resolve(win32.dirname(shimPath), relative);
  // A shim that runs its target through node names node before the target, either as `node`,
  // `node.exe`, or the `%_prog%` variable npm sets to one of them.
  const beforeTarget = line.slice(0, line.toLowerCase().lastIndexOf(relative.toLowerCase()));
  const viaNode = /\bnode(?:\.exe)?\b|%_prog%/i.test(beforeTarget);
  return { target, viaNode };
}

function isNodeScript(path: string, fs: CommandFileSystem): boolean {
  if (NODE_SCRIPT_EXTENSIONS.has(win32.extname(path).toLowerCase())) return true;
  if (win32.extname(path) !== "") return false;
  return /^#![^\n]*\bnode\b/.test(fs.readHead(path, SCRIPT_HEAD_LIMIT) ?? "");
}

/** The node.exe a shim would use: the one beside it, else the first on PATH. */
function nodeFor(shimPath: string, env: CommandEnv, fs: CommandFileSystem): string | null {
  const beside = win32.join(win32.dirname(shimPath), "node.exe");
  if (fs.isFile(beside)) return beside;
  return findOnPath("node", env, fs, [...EXECUTABLE_EXTENSIONS]);
}

function commandFromShim(shim: string, args: readonly string[], env: CommandEnv, fs: CommandFileSystem): AgentCommand {
  const content = fs.readHead(shim, SHIM_READ_LIMIT);
  if (content === null) throw unsupported(shim, "it cannot be read");
  const parsed = readShimTarget(shim, content);
  if (parsed === null) throw unsupported(shim, "it is not an npm, pnpm or Yarn command shim");
  const { target, viaNode } = parsed;
  if (!fs.isFile(target)) throw unsupported(shim, `its target ${target} does not exist`);
  const extension = win32.extname(target).toLowerCase();
  if (EXECUTABLE_EXTENSIONS.has(extension) && !viaNode) return { command: target, args: [...args] };
  if (!viaNode || !isNodeScript(target, fs)) throw unsupported(shim, "its target is neither an executable nor a Node script");
  const node = nodeFor(shim, env, fs);
  if (node === null) throw unsupported(shim, "it runs a Node script, and node.exe is not on PATH");
  return { command: node, args: [target, ...args] };
}

/**
 * Resolves an agent binary to a command that starts without a shell. Elsewhere the bare name is
 * kept, and the OS resolves it from the PATH of the environment the CLI receives. On Windows the
 * name is resolved here from that environment's PATH and PATHEXT to an absolute `.exe`/`.com`, or
 * through an npm/pnpm/Yarn `.cmd` shim to its executable or to `node.exe <script>`; anything else
 * (a `.ps1`-only install, a hand-written batch file) is refused instead of run through a shell.
 */
export function resolveAgentCommand(
  binary: string,
  args: readonly string[],
  options: ResolveAgentCommandOptions,
): AgentCommand {
  if ((options.platform ?? process.platform) !== "win32") return { command: binary, args: [...args] };
  if (!/^[\w.-]+$/.test(binary)) throw unsupported(binary, "an agent binary must be a bare command name");
  const fs = options.fs ?? nodeCommandFileSystem;
  const launcher = findOnPath(binary, options.env, fs, searchExtensions(options.env));
  if (launcher === null) throw new AgentCommandError("missing", `${binary} was not found on PATH`);
  const extension = win32.extname(launcher).toLowerCase();
  return EXECUTABLE_EXTENSIONS.has(extension)
    ? { command: launcher, args: [...args] }
    : commandFromShim(launcher, args, options.env, fs);
}
