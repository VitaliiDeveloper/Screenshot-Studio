// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { link, lstat, open, readFile, realpath, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { readIdentifiedProjectSnapshot, serializeProject, writeProjectConditionalAtomic } from "./project-file.js";
import { project } from "./project-file-test-fixtures.js";
import {
  ProjectPathError,
  createProjectCreationIntent,
  inspectProjectPublicationFile,
  projectCreationIntentPath,
  resolveExistingProjectPath,
  serializeProjectCreationIntent,
} from "./project-path.js";

afterEach(removeTempRoots);

async function temporaryDirectory(): Promise<string> {
  const directory = await makeTempRoot("screenshot-studio-project-path-");
  return directory;
}

describe("existing project path identity", () => {
  it("does not read a followed publication symlink when open ignores no-follow flags", async () => {
    const directory = await temporaryDirectory();
    const projectPath = join(directory, "app-store-screenshots.json");
    const displacedPath = join(directory, "displaced.json");
    const outsidePath = join(directory, "outside.json");
    await writeFile(projectPath, "project bytes\n");
    await writeFile(outsidePath, "outside sentinel\n");
    let readAttempted = false;

    await expect(inspectProjectPublicationFile(projectPath, {
      openFile: async (path) => {
        await rename(path, displacedPath);
        await symlink(outsidePath, path);
        const handle = await open(path, "r");
        return {
          stat: handle.stat.bind(handle),
          readFile: async () => {
            readAttempted = true;
            return handle.readFile();
          },
          close: handle.close.bind(handle),
        };
      },
    })).rejects.toThrow(/regular file|symbolic link|changed/i);

    expect(readAttempted).toBe(false);
    expect(await readFile(outsidePath, "utf8")).toBe("outside sentinel\n");
  });

  it("resolves a symlink alias to its canonical absolute regular-file target", async () => {
    const directory = await temporaryDirectory();
    const projectPath = join(directory, "app-store-screenshots.json");
    const aliasPath = join(directory, "project-alias.json");
    await writeFile(projectPath, "{}\n");
    await symlink(projectPath, aliasPath);

    await expect(resolveExistingProjectPath(aliasPath)).resolves.toBe(await realpath(projectPath));
  });

  it.each(["none", "malformed", "stale"])("resolves the lock identity during atomic replacement with %s recovery intent", async (intentKind) => {
    const directory = await temporaryDirectory();
    const projectPath = join(directory, "app-store-screenshots.json");
    const aliasPath = join(directory, "project-alias.json");
    const stagePath = join(directory, ".writer.tmp");
    const initialBytes = serializeProject(project("Initial"));
    await writeFile(projectPath, initialBytes);
    await symlink(projectPath, aliasPath);
    const canonicalPath = await realpath(projectPath);
    const token = "00000000-0000-4000-8000-000000000001";
    const intentPath = projectCreationIntentPath(projectPath, token);
    let intentBytes: string | undefined;
    if (intentKind === "malformed") intentBytes = "{}\n";
    if (intentKind === "stale") {
      const evidence = await inspectProjectPublicationFile(projectPath);
      intentBytes = serializeProjectCreationIntent(createProjectCreationIntent(projectPath, token, evidence.revision, evidence.identity));
      await rename(projectPath, join(directory, "displaced-project.json"));
      await writeFile(stagePath, initialBytes);
      await rename(stagePath, projectPath);
    }
    if (intentBytes !== undefined) await writeFile(intentPath, intentBytes);

    await Promise.all([
      (async () => {
        for (let revision = 0; revision < 40; revision += 1) {
          const observed = await readIdentifiedProjectSnapshot(projectPath);
          await writeProjectConditionalAtomic(projectPath, project(`Revision ${revision}`), observed);
        }
      })(),
      (async () => {
        for (let read = 0; read < 80; read += 1) {
          await expect(resolveExistingProjectPath(aliasPath)).resolves.toBe(canonicalPath);
        }
      })(),
    ]);
    if (intentBytes !== undefined) expect(await readFile(intentPath, "utf8")).toBe(intentBytes);
    expect((await readIdentifiedProjectSnapshot(projectPath)).project.meta.name).toBe("Revision 39");
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("rejects a directory target with an actionable project-path error", async () => {
    const directory = await temporaryDirectory();

    await expect(resolveExistingProjectPath(directory)).rejects.toMatchObject({
      name: "ProjectPathError",
      message: expect.stringMatching(/regular file/),
    });
    await expect(resolveExistingProjectPath(directory)).rejects.toBeInstanceOf(ProjectPathError);
  });

  it("rejects hard-linked project files so aliases cannot bypass lock identity", async () => {
    const directory = await temporaryDirectory();
    const projectPath = join(directory, "app-store-screenshots.json");
    const hardLinkPath = join(directory, "hard-link.json");
    await writeFile(projectPath, "{}\n");
    await link(projectPath, hardLinkPath);

    await expect(resolveExistingProjectPath(projectPath)).rejects.toThrow(/hard links.*copy/i);
    await expect(resolveExistingProjectPath(hardLinkPath)).rejects.toThrow(/hard links.*copy/i);
    expect((await lstat(projectPath)).nlink).toBe(2);
    expect((await lstat(hardLinkPath)).nlink).toBe(2);
  });

  it("preserves an app-shaped stage name when it is not a hard link to the project", async () => {
    const directory = await temporaryDirectory();
    const projectPath = join(directory, "app-store-screenshots.json");
    const hardLinkPath = join(directory, "unknown-hard-link.json");
    const stageLookalike = join(
      directory,
      ".app-store-screenshots.json.45eb10e2-0449-4bdd-bf79-674090b656a2.tmp",
    );
    await writeFile(projectPath, "{}\n");
    await link(projectPath, hardLinkPath);
    await writeFile(stageLookalike, "independent sentinel");

    await expect(resolveExistingProjectPath(projectPath)).rejects.toThrow(/hard links.*copy/i);

    expect(await readFile(stageLookalike, "utf8")).toBe("independent sentinel");
    expect((await lstat(projectPath)).nlink).toBe(2);
    expect((await lstat(hardLinkPath)).nlink).toBe(2);
  });
});
