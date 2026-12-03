// SPDX-License-Identifier: Apache-2.0
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { access, chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import type { Stats } from "node:fs";
import {
  attachmentRoot,
  createRunFolder,
  isPrivateDirectory,
  removeRunFolder,
  sweepStaleRunFolders,
} from "./agent-attachment-store.server.js";

const root = attachmentRoot();
const exists = (path: string) => access(path).then(() => true, () => false);
const PNG = { type: "png" as const, bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) };
let deadPid: number;
const created: string[] = [];

beforeEach(() => {
  // A pid far above any live process: kill(pid, 0) answers ESRCH.
  deadPid = 4_194_000 + Math.floor(Math.random() * 1_000);
});

afterEach(async () => {
  await Promise.all(created.splice(0).map(removeRunFolder));
  await removeRunFolder(join(root, String(deadPid)));
});

const dirStats = (overrides: { uid?: number; mode?: number; directory?: boolean; symlink?: boolean } = {}) => ({
  isDirectory: () => overrides.directory ?? true,
  isSymbolicLink: () => overrides.symlink ?? false,
  uid: overrides.uid ?? 501,
  mode: overrides.mode ?? 0o40700,
}) as unknown as Stats;

describe("private directory rule", () => {
  const posix = { platform: "linux" as const, uid: 501, home: "/home/ann" };
  const w = (...parts: string[]) => win32.join(...parts);
  const windows = { platform: "win32" as const, uid: undefined, home: w("C:/", "Users", "Ann") };

  it("needs the user's own uid and no group or other bits on POSIX", () => {
    expect(isPrivateDirectory(dirStats(), "/tmp/x", posix)).toBe(true);
    expect(isPrivateDirectory(dirStats({ uid: 0 }), "/tmp/x", posix)).toBe(false);
    expect(isPrivateDirectory(dirStats({ mode: 0o40750 }), "/tmp/x", posix)).toBe(false);
    expect(isPrivateDirectory(dirStats({ symlink: true, directory: false }), "/tmp/x", posix)).toBe(false);
  });

  it("needs a real folder inside the user's profile on Windows, where mode bits mean nothing", () => {
    // Node reports every Windows folder as uid 0 with 0o777-ish modes.
    const ntfs = dirStats({ uid: 0, mode: 0o40666 });
    expect(isPrivateDirectory(ntfs, w("C:/Users/Ann/AppData/Local/Temp/screenshot-studio-agent-attachments"), windows)).toBe(true);
    expect(isPrivateDirectory(ntfs, w("c:/users/ann/AppData/Local/Temp"), windows)).toBe(true);
    expect(isPrivateDirectory(ntfs, w("C:/Temp/screenshot-studio-agent-attachments"), windows)).toBe(false);
    expect(isPrivateDirectory(ntfs, w("C:/Users/Ann2/Temp"), windows)).toBe(false);
    expect(isPrivateDirectory(ntfs, w("C:/Users/Ann"), windows)).toBe(false);
    expect(isPrivateDirectory(ntfs, w("D:/Users/Ann/Temp"), windows)).toBe(false);
    expect(isPrivateDirectory(dirStats({ directory: false, symlink: true }), w("C:/Users/Ann/Temp"), windows)).toBe(false);
  });
});

// The run-folder tests below rely on POSIX owner and mode bits, which Windows does not have; the
// rule above covers Windows.
describe.skipIf(process.platform === "win32")("agent attachment run folders", () => {
  it("names files from the detected type under a private folder of this server", async () => {
    const { dir, files } = await createRunFolder([PNG, { type: "webp", bytes: PNG.bytes }]);
    created.push(dir);

    expect(files).toEqual([join(dir, "1.png"), join(dir, "2.webp")]);
    expect(dir.startsWith(join(await realpath(root), String(process.pid)))).toBe(true);
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(files[0]!)).mode & 0o777).toBe(0o600);
    expect([...await readFile(files[0]!)]).toEqual([...PNG.bytes]);
    await removeRunFolder(dir);
    expect(await exists(dir)).toBe(false);
    await removeRunFolder(dir);
  });

  it("at server start removes folders of dead servers, never a live server's", async () => {
    const { dir } = await createRunFolder([PNG]);
    created.push(dir);
    const dead = join(root, String(deadPid), "run-left-behind");
    await mkdir(dead, { recursive: true });
    await writeFile(join(dead, "1.png"), PNG.bytes);
    const parent = join(root, String(process.ppid));
    const liveOther = await mkdir(join(parent, "run-other"), { recursive: true }).then(() => true, () => false);

    await sweepStaleRunFolders();

    expect(await exists(join(root, String(deadPid)))).toBe(false);
    expect(await exists(dir)).toBe(true);
    if (liveOther) {
      expect(await readdir(parent)).toContain("run-other");
      await removeRunFolder(join(parent, "run-other"));
    }
  });

  it("never follows or deletes through a root that is a symlink to someone else's folder", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "attachment-root-"));
    const victim = join(scratch, "victim");
    await mkdir(join(victim, "notes"), { recursive: true });
    await writeFile(join(victim, "keep-me.txt"), "mine");
    const original = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      await symlink(victim, attachmentRoot());

      await sweepStaleRunFolders();
      await expect(createRunFolder([PNG])).rejects.toThrow(/private directory/);

      expect((await readdir(victim)).sort()).toEqual(["keep-me.txt", "notes"]);
    } finally {
      if (original === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = original;
      await rm(scratch, { recursive: true, force: true });
    }
  });

  it("sweeps only numeric folders and refuses a root other users can enter", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "attachment-root-"));
    const original = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      await mkdir(join(attachmentRoot(), "notes"), { recursive: true, mode: 0o700 });
      await sweepStaleRunFolders();
      expect(await readdir(attachmentRoot())).toEqual(["notes"]);

      await chmod(attachmentRoot(), 0o777);
      await expect(createRunFolder([PNG])).rejects.toThrow(/private directory/);
    } finally {
      if (original === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = original;
      await rm(scratch, { recursive: true, force: true });
    }
  });
});
