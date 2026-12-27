// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { open, readFile, rename, stat, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  projectRevision,
  readIdentifiedProjectSnapshot,
  readProjectSnapshot,
  serializeProject,
} from "./project-file.js";
import { resolveExistingProjectPath } from "./project-path.js";
import { project, workspace } from "./project-file-test-fixtures.js";

afterEach(removeTempRoots);

async function capturedRejection(promise: Promise<unknown>): Promise<{ rejected: boolean; reason: unknown }> {
  try {
    await promise;
    return { rejected: false, reason: undefined };
  } catch (reason) {
    return { rejected: true, reason };
  }
}

describe("project-file", () => {
  it("serializes deterministically and hashes the exact persisted bytes", () => {
    const bytes = `${JSON.stringify(project(), null, 2)}\n`;
    expect(serializeProject(project())).toBe(bytes);
    expect(projectRevision(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(projectRevision(new TextEncoder().encode(bytes))).toBe(projectRevision(bytes));
  });

  it("reads, parses, and hashes one exact project snapshot", async () => {
    const { projectPath } = await workspace("project-snapshot-read-");
    const bytes = `${JSON.stringify(project("Exact bytes"), null, 2)}\n`;
    await writeFile(projectPath, bytes);

    await expect(readProjectSnapshot(projectPath)).resolves.toEqual({
      project: project("Exact bytes"),
      revision: createHash("sha256").update(bytes).digest("hex"),
    });
  });

  it("returns the stable device and inode inspected from the same opened snapshot handle", async () => {
    const { projectPath } = await workspace("project-snapshot-identity-");
    await writeFile(projectPath, serializeProject(project("Identified")));

    const snapshot = await readIdentifiedProjectSnapshot(projectPath);
    const fileStats = await stat(projectPath, { bigint: true });

    expect(snapshot).toMatchObject({
      project: project("Identified"),
      identity: { device: fileStats.dev, inode: fileStats.ino },
    });
    expect(typeof snapshot.identity.device).toBe("bigint");
    expect(typeof snapshot.identity.inode).toBe("bigint");
  });

  // Windows can deny the rename while this test deliberately holds the old file open.
  it.skipIf(process.platform === "win32").each([1, 2])("retries a snapshot replaced by an atomic writer after stat %i", async (replaceAfterStat) => {
    const { directory, projectPath } = await workspace("project-snapshot-atomic-replacement-");
    const stagePath = join(directory, ".writer.tmp");
    const newerBytes = serializeProject(project("Newer"));
    await writeFile(projectPath, serializeProject(project("Older")));
    await writeFile(stagePath, newerBytes);
    let statCalls = 0;

    const snapshot = await readIdentifiedProjectSnapshot(projectPath, {
      openSnapshot: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: async (options) => {
            const stats = await handle.stat(options);
            statCalls += 1;
            if (statCalls === replaceAfterStat) await rename(stagePath, projectPath);
            return stats;
          },
          readFile: handle.readFile.bind(handle),
          close: handle.close.bind(handle),
        };
      },
    });
    const current = await stat(projectPath, { bigint: true });
    expect(snapshot).toEqual({
      project: project("Newer"),
      revision: projectRevision(newerBytes),
      identity: { device: current.dev, inode: current.ino },
    });
  });

  it("preserves an undefined rejection from the opened snapshot handle", async () => {
    const { projectPath } = await workspace("project-snapshot-undefined-error-");
    await writeFile(projectPath, serializeProject(project("Observed")));

    const outcome = await capturedRejection(readIdentifiedProjectSnapshot(projectPath, {
      openSnapshot: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: handle.stat.bind(handle),
          readFile: async () => { throw undefined; },
          close: handle.close.bind(handle),
        };
      },
    }));

    expect(outcome).toEqual({ rejected: true, reason: undefined });
  });

  it("hashes the original bytes when UTF-8 decoding replaces invalid string data", async () => {
    const { projectPath } = await workspace("project-snapshot-raw-bytes-");
    const bytes = Buffer.from(serializeProject(project("Raw X bytes")));
    const invalidByteIndex = bytes.indexOf("X");
    bytes[invalidByteIndex] = 0xff;
    await writeFile(projectPath, bytes);

    await expect(readProjectSnapshot(projectPath)).resolves.toEqual({
      project: project("Raw � bytes"),
      revision: createHash("sha256").update(bytes).digest("hex"),
    });
  });

  it("does not follow a symlink swapped in after canonical path resolution", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-symlink-swap-");
    const outsidePath = join(directory, "outside.json");
    const displacedPath = join(directory, "displaced.json");
    const outsideBytes = serializeProject(project("Outside sentinel"));
    await writeFile(projectPath, serializeProject(project("Observed")));
    await writeFile(outsidePath, outsideBytes);
    const canonicalPath = await resolveExistingProjectPath(projectPath);
    await expect(readIdentifiedProjectSnapshot(canonicalPath, {
      beforeSnapshotOpen: async () => {
        await rename(projectPath, displacedPath);
        await symlink(outsidePath, projectPath);
      },
    })).rejects.toThrow(/symbolic link|no.follow/i);

    expect(await readFile(outsidePath, "utf8")).toBe(outsideBytes);
  });

  it("rejects a named-path rebound after recovery before reading snapshot bytes", async () => {
    const { directory, projectPath } = await workspace("project-snapshot-post-recovery-swap-");
    const displacedPath = join(directory, "displaced.json");
    const outsidePath = join(directory, "outside.json");
    const outsideBytes = serializeProject(project("Outside sentinel"));
    await writeFile(projectPath, serializeProject(project("Observed")));
    await writeFile(outsidePath, outsideBytes);
    let statCalls = 0;
    let readAttempted = false;

    await expect(readIdentifiedProjectSnapshot(projectPath, {
      openSnapshot: async (path, flags) => {
        const handle = await open(path, flags);
        return {
          stat: async (options) => {
            statCalls += 1;
            if (statCalls === 2) {
              await rename(projectPath, displacedPath);
              await symlink(outsidePath, projectPath);
            }
            return handle.stat(options);
          },
          readFile: async () => {
            readAttempted = true;
            return handle.readFile();
          },
          close: handle.close.bind(handle),
        };
      },
    })).rejects.toThrow(/changed|symbolic link/i);

    expect(readAttempted).toBe(false);
    expect(await readFile(outsidePath, "utf8")).toBe(outsideBytes);
  });
});
