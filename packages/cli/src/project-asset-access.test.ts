// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const failure = vi.hoisted(() => ({ operation: "", basename: "", code: "" }));

function failingFs(actual: typeof import("node:fs/promises")) {
  const fail = (operation: string, path: unknown) => {
    if (failure.code && failure.operation === operation && String(path).endsWith(failure.basename)) {
      throw Object.assign(new Error(`${failure.code}: simulated ${operation} failure`), { code: failure.code });
    }
  };
  return {
    ...actual,
    realpath: async (...args: Parameters<typeof actual.realpath>) => {
      fail("realpath", args[0]);
      return actual.realpath(...args);
    },
    readFile: (async (...args: Parameters<typeof actual.readFile>) => {
      fail("readFile", args[0]);
      return actual.readFile(...args);
    }) as typeof actual.readFile,
  };
}

vi.mock("node:fs/promises", async (importOriginal) => failingFs(await importOriginal()));

const { serveProjectAssetPath } = await import("./project-asset.js");

const roots: string[] = [];

afterEach(async () => {
  Object.assign(failure, { operation: "", basename: "", code: "" });
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
});

async function project(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "project-asset-access-"));
  roots.push(root);
  await mkdir(join(root, "assets"));
  await writeFile(join(root, "assets", "shot.png"), "png-bytes");
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, "{}\n");
  return projectPath;
}

describe("serveProjectAssetPath filesystem errors", () => {
  it.each([
    ["realpath", "app-store-screenshots.json", "EACCES"],
    ["realpath", "shot.png", "ELOOP"],
    ["readFile", "shot.png", "EACCES"],
    ["readFile", "shot.png", "EPERM"],
  ])("propagates %s %s %s instead of answering 404", async (operation, basename, code) => {
    const projectPath = await project();
    Object.assign(failure, { operation, basename, code });

    await expect(serveProjectAssetPath(projectPath, "assets/shot.png")).rejects.toMatchObject({ code });
  });

  it.each([
    ["realpath", "app-store-screenshots.json", "ENOENT", "project not found"],
    ["realpath", "shot.png", "ENOTDIR", "not found"],
    ["readFile", "shot.png", "ENOENT", "not found"],
  ])("answers 404 when %s %s meets %s", async (operation, basename, code, error) => {
    const projectPath = await project();
    Object.assign(failure, { operation, basename, code });

    const response = await serveProjectAssetPath(projectPath, "assets/shot.png");
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error });
  });

  it.each([
    ["realpath", "app-store-screenshots.json", "ENAMETOOLONG", "project not found"],
    ["realpath", "shot.png", "ENAMETOOLONG", "not found"],
  ])("answers 404 when %s %s meets the client-caused %s", async (operation, basename, code, error) => {
    const projectPath = await project();
    Object.assign(failure, { operation, basename, code });

    const response = await serveProjectAssetPath(projectPath, "assets/shot.png");
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error });
  });

  it("answers 404 for EINVAL only on Windows, where it means an illegal file name", async () => {
    const projectPath = await project();
    Object.assign(failure, { operation: "realpath", basename: "shot.png", code: "EINVAL" });

    const served = serveProjectAssetPath(projectPath, "assets/shot.png");
    if (process.platform === "win32") expect((await served).status).toBe(404);
    else await expect(served).rejects.toMatchObject({ code: "EINVAL" });
  });

  it("answers 404 for a real path too long for the filesystem", async () => {
    const projectPath = await project();
    const response = await serveProjectAssetPath(projectPath, `assets/${"a".repeat(40_000)}.png`);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: "not found" });

    const project404 = await serveProjectAssetPath(join(projectPath, "..", `${"p".repeat(40_000)}.json`), "assets/shot.png");
    expect(project404.status).toBe(404);
    await expect(project404.json()).resolves.toEqual({ error: "project not found" });
  });

  it("answers 400 for a NUL byte, which Node refuses before any filesystem call", async () => {
    const projectPath = await project();
    for (const [requestedProject, path] of [[projectPath, "assets/shot\0.png"], [`${projectPath}\0`, "assets/shot.png"]] as const) {
      const response = await serveProjectAssetPath(requestedProject, path);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid path" });
    }
  });

  it("serves the asset when nothing fails", async () => {
    const response = await serveProjectAssetPath(await project(), "assets/shot.png");
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("png-bytes");
  });
});
