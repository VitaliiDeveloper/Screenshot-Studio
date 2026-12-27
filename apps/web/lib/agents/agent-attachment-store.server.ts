// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { rmSync } from "node:fs";
import type { Stats } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { ATTACHMENT_EXTENSIONS, type AgentAttachment } from "./agent-attachments.js";

const ROOT_NAME = "screenshot-studio-agent-attachments";
const uid = process.getuid?.();

export interface AgentRunFolder {
  dir: string;
  files: string[];
}

// Runs live in `<root>/<server pid>/<run>`, so a server removes only what a dead server left behind.
// The root is per user: a shared temp directory (Linux /tmp) lets another user pre-create the name.
export const attachmentRoot = () => join(tmpdir(), uid === undefined ? ROOT_NAME : `${ROOT_NAME}-${uid}`);
const ownFolder = () => join(attachmentRoot(), String(process.pid));

// Agent runs end with their process tree, but a server that exits mid-run skips every other cleanup.
process.once("exit", () => rmSync(ownFolder(), { recursive: true, force: true }));

export interface PrivacyContext {
  platform: NodeJS.Platform;
  uid: number | undefined;
  /** The user's profile folder, symlinks resolved. */
  home: string;
}

/**
 * Whether a directory only this user can enter. POSIX reads the owner and mode bits. Windows has
 * neither (Node reports uid 0 and mode 0o666/0o777), and its per-user access lives in ACLs that
 * Node cannot read; a folder inside the user's own profile inherits the profile's ACL, which grants
 * only the user, SYSTEM and Administrators, so there the folder must resolve inside that profile.
 * The default temp folder (`%LOCALAPPDATA%\Temp`) does; a temp folder moved to a shared drive does
 * not, and is refused rather than trusted.
 */
export function isPrivateDirectory(info: Stats, realPath: string, context: PrivacyContext): boolean {
  if (!info.isDirectory() || info.isSymbolicLink()) return false;
  if (context.platform === "win32") {
    const inside = win32.relative(context.home.toLowerCase(), realPath.toLowerCase());
    return inside !== "" && !inside.startsWith("..") && !win32.isAbsolute(inside);
  }
  return (context.uid === undefined || info.uid === context.uid) && (info.mode & 0o077) === 0;
}

/** A real directory (never a symlink) that only this user can enter, or an error. */
async function requirePrivateDirectory(path: string): Promise<void> {
  const info = await lstat(path);
  const realPath = info.isDirectory() ? await realpath(path) : path;
  const home = process.platform === "win32" ? await realpath(homedir()) : homedir();
  if (!isPrivateDirectory(info, realPath, { platform: process.platform, uid, home })) {
    throw new Error(`${path} is not a private directory of this user`);
  }
}

export async function privateDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  await requirePrivateDirectory(path);
}

/**
 * Writes the attachments into a fresh folder outside every project. The file names are generated
 * here from the detected type, so nothing the client sent reaches the file system or a CLI argument.
 */
export async function createRunFolder(attachments: readonly AgentAttachment[]): Promise<AgentRunFolder> {
  await privateDirectory(attachmentRoot());
  await privateDirectory(ownFolder());
  // Resolved once so the paths handed to a CLI do not depend on a symlinked temp directory.
  const dir = await mkdtemp(join(await realpath(ownFolder()), "run-"));
  try {
    const files = await Promise.all(attachments.map(async ({ type, bytes }, index) => {
      const file = join(dir, `${index + 1}.${ATTACHMENT_EXTENSIONS[type]}`);
      await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
      return file;
    }));
    return { dir, files };
  } catch (error) {
    await removeRunFolder(dir);
    throw error;
  }
}

export async function removeRunFolder(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true }).catch(() => undefined);
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists under another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Server start: removes the run folders of servers that no longer exist. A live server's folders,
 * including this process's own, stay.
 * shortcut: a crashed server's pid reused by a live process keeps that folder until the process ends.
 */
export async function sweepStaleRunFolders(root = attachmentRoot()): Promise<void> {
  // A root this user does not own is left alone; nothing under it is ours to delete.
  const entries = await requirePrivateDirectory(root).then(() => readdir(root), () => []);
  await Promise.all(entries.filter((name) => /^\d+$/.test(name)).map(async (name) => {
    const pid = Number(name);
    if (pid === process.pid || processAlive(pid)) return;
    await rm(join(root, name), { recursive: true, force: true }).catch(() => undefined);
  }));
}
