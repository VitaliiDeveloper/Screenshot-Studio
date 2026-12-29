// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { ProjectPathError } from "@screenshot-studio/core/storage";
import { captureImportIntentPath } from "@screenshot-studio/cli/capture-import-recovery";
import { DURABLE_SCENARIO_TIMEOUT_MS, makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  PROJECT_SESSION_COOKIE,
  projectSessionRegistry,
} from "@web/lib/session/project-session.server.js";
import { fixture as managedProjectFixture } from "@web/lib/managed-projects/managed-project-lifecycle-test-fixtures.js";
import { ManagedProjectRepository } from "@web/lib/managed-projects/managed-project-repository.server.js";
import { GET, PUT } from "./route.js";

const storageHooks = vi.hoisted(() => ({
  unreadableAliases: new Set<string>(),
  beforeDestinationRevalidation: undefined as undefined | ((projectPath: string) => Promise<void>),
  beforeSnapshotOpen: undefined as undefined | ((projectPath: string) => Promise<void>),
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    realpath: async (...args: Parameters<typeof actual.realpath>) => {
      if (storageHooks.unreadableAliases.has(String(args[0]))) {
        throw Object.assign(new Error("Cannot resolve alias"), { code: "EIO" });
      }
      return actual.realpath(...args);
    },
  };
});

vi.mock("@screenshot-studio/core/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@screenshot-studio/core/storage")>();
  return {
    ...actual,
    readMigratableProjectSnapshot: (projectPath: string, options = {}) =>
      actual.readMigratableProjectSnapshot(projectPath, { ...options, beforeSnapshotOpen: storageHooks.beforeSnapshotOpen }),
    writeProjectConditionalAtomic: async (
      ...args: Parameters<typeof actual.writeProjectConditionalAtomic>
    ): ReturnType<typeof actual.writeProjectConditionalAtomic> => {
      const dependencies = args[3] ?? {};
      return actual.writeProjectConditionalAtomic(args[0], args[1], args[2], {
        ...dependencies,
        beforeDestinationRevalidation: async (projectPath) => {
          await dependencies.beforeDestinationRevalidation?.(projectPath);
          await storageHooks.beforeDestinationRevalidation?.(projectPath);
        },
      });
    },
  };
});

const validProject = {
  meta: { name: "T", schemaVersion: 1 },
  fonts: [],
  preferredExportLayoutId: "primary",
  layouts: [{
    id: "primary",
    name: "Primary",
    mode: "isolated",
    screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 660, height: 1434 },
      background: { type: "solid", color: "#000000" },
      elements: [],
    }],
  }],
};

let dir: string;
let file: string;
let currentProjectId: string | undefined;

function quotedRevision(bytes: string | Buffer): string {
  return `"${createHash("sha256").update(bytes).digest("hex")}"`;
}

function cookieFor(sessionId: string): string {
  return `${PROJECT_SESSION_COOKIE}=${encodeURIComponent(sessionId)}`;
}

function getRequest(cookie?: string): Request {
  return new Request("http://x/api/project", { headers: cookie ? { cookie } : undefined });
}

async function currentRevision(): Promise<string> {
  const response = await GET(getRequest());
  expect(response.status).toBe(200);
  const revision = response.headers.get("etag");
  currentProjectId = response.headers.get("x-project-id") ?? undefined;
  expect(revision).toBeTruthy();
  expect(currentProjectId).toBeTruthy();
  return revision!;
}

function putRequest(project: unknown, revision?: string, projectId = currentProjectId): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (revision) headers.set("if-match", revision);
  if (projectId) headers.set("x-project-id", projectId);
  return new Request("http://x/api/project", {
    method: "PUT",
    headers,
    body: JSON.stringify(project),
  });
}

beforeEach(async () => {
  storageHooks.beforeDestinationRevalidation = undefined;
  storageHooks.beforeSnapshotOpen = undefined;
  currentProjectId = undefined;
  dir = await makeTempRoot("proj-");
  file = join(dir, "app-store-screenshots.json");
  writeFileSync(file, JSON.stringify(validProject));
  process.env.PROJECT_PATH = file;
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  storageHooks.unreadableAliases.clear();
  storageHooks.beforeDestinationRevalidation = undefined;
  storageHooks.beforeSnapshotOpen = undefined;
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

describe("GET /api/project", () => {
  it("resolves each request through its active project session", async () => {
    const first = await projectSessionRegistry.openLocal(file);
    const secondDir = await makeTempRoot("proj-second-");
    const secondFile = join(secondDir, "app-store-screenshots.json");
    const secondProject = structuredClone(validProject);
    secondProject.meta.name = "Second";
    writeFileSync(secondFile, JSON.stringify(secondProject));

    const firstResponse = await GET(getRequest(cookieFor(first.descriptor.sessionId)));
    const second = await projectSessionRegistry.openLocal(secondFile);
    const secondResponse = await GET(getRequest(cookieFor(second.descriptor.sessionId)));

    expect(firstResponse.status).toBe(200);
    expect((await firstResponse.json()).meta.name).toBe("T");
    expect(firstResponse.headers.get("x-project-id")).toBe(first.projectId);
    expect(secondResponse.status).toBe(200);
    expect((await secondResponse.json()).meta.name).toBe("Second");
    expect(secondResponse.headers.get("x-project-id")).toBe(second.projectId);
  });

  it("returns 409 without a selected or configured project", async () => {
    delete process.env.PROJECT_PATH;

    const response = await GET(getRequest());

    expect(response.status).toBe(409);
  });

  it("keeps an explicitly configured project as a compatibility seed", async () => {
    const response = await GET(getRequest());

    expect(response.status).toBe(200);
    expect((await response.json()).meta.name).toBe("T");
  });

  it("returns the parsed project and an ETag from the same exact bytes", async () => {
    const bytes = `${JSON.stringify(validProject, null, 4)}\n`;
    writeFileSync(file, bytes);

    const res = await GET(getRequest());

    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe(quotedRevision(bytes));
    expect(res.headers.get("x-project-id")).toMatch(/^[a-f0-9]{64}$/);
    expect(res.headers.get("x-project-id")).not.toContain(dir);
    const body = await res.json();
    expect(body.meta.name).toBe("T");
    expect(body).toMatchObject({
      preferredExportLayoutId: "primary",
      layouts: [{ id: "primary", mode: "isolated" }],
      meta: { schemaVersion: 1 },
    });
  });

  it("answers an unchanged If-None-Match revision with 304 and no body", async () => {
    const revision = await currentRevision();

    const unchanged = await GET(new Request("http://x/api/project", {
      headers: { "if-none-match": revision },
    }));
    writeFileSync(file, `${JSON.stringify(validProject, null, 2)}\n`);
    const changed = await GET(new Request("http://x/api/project", {
      headers: { "if-none-match": revision },
    }));

    expect(unchanged.status).toBe(304);
    expect(unchanged.headers.get("etag")).toBe(revision);
    expect(unchanged.headers.get("x-project-id")).toBe(currentProjectId);
    expect(await unchanged.text()).toBe("");
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(revision);
  });

  it("rejects a conditional read from a different project", async () => {
    const revision = await currentRevision();
    const response = await GET(new Request("http://x/api/project", {
      headers: { "if-none-match": revision, "x-project-id": "different-project" },
    }));

    expect(response.status).toBe(409);
  });

  it.each(["directory", "dangling link", "non-directory parent"])("identifies a local project with a %s", async (kind) => {
    const folder = join(dir, "local");
    const path = join(folder, "app-store-screenshots.json");
    mkdirSync(folder);
    writeFileSync(path, JSON.stringify(validProject));
    const session = await projectSessionRegistry.openLocal(path);
    process.env.PROJECT_PATH = path;
    if (kind === "non-directory parent") {
      renameSync(folder, folder + ".moved");
      writeFileSync(folder, "not a directory");
    } else {
      rmSync(path);
      if (kind === "directory") mkdirSync(path);
      else symlinkSync(join(dir, "absent"), path);
    }

    for (const cookie of [cookieFor(session.descriptor.sessionId), undefined]) {
      const request = getRequest(cookie);
      request.headers.set("x-project-id", session.projectId);
      const response = await GET(request);
      // Without O_NOFOLLOW the OS can report a missing target instead of a bad link.
      if (process.platform === "win32" && kind !== "directory") expect([404, 422]).toContain(response.status);
      else expect(response.status).toBe(!cookie && kind === "dangling link" ? 404 : 422);
      expect(response.headers.get("x-project-id")).toBe(session.projectId);
    }
  });

  it.each([
    ["file", "missing", 404], ["directory", "missing", 404],
    ["file", "invalid", 422], ["directory", "invalid", 422],
    ["file", "hard-linked", 422],
  ] as const)("identifies a managed project with its %s %s without falling back to local", async (kind, state, status) => {
    const { project, repository, config } = await managedProjectFixture();
    vi.stubEnv("SCREENSHOT_STUDIO_DATA_ROOT", config.root);
    const open = repository.open.bind(repository);
    vi.spyOn(ManagedProjectRepository.prototype, "open").mockImplementation(open);
    const session = await projectSessionRegistry.openManaged(project.id);
    const cookie = cookieFor(session.descriptor.sessionId);
    const revision = (await GET(getRequest(cookie))).headers.get("etag")!;
    const path = kind === "file" ? project.projectPath : project.projectDirectory;
    renameSync(path, path + ".moved");
    if (state === "hard-linked") linkSync(path + ".moved", path);
    if (state === "invalid") {
      if (kind === "file") mkdirSync(path);
      else writeFileSync(path, "not a directory");
    }

    for (const source of [cookie, `screenshot_studio_managed_project=${project.id}`]) {
      const request = getRequest(source);
      request.headers.set("if-none-match", revision);
      request.headers.set("x-project-id", project.id);
      const response = await GET(request);
      expect(response.status).toBe(status);
      expect(response.headers.get("x-project-id")).toBe(project.id);
      request.headers.set("x-project-id", "other-project");
      expect((await GET(request)).status).toBe(409);
    }

    if (state !== "missing") rmSync(path, { recursive: true });
    renameSync(path + ".moved", path);
    expect((await GET(getRequest(cookie))).headers.get("x-project-id")).toBe(project.id);
  });

  it.each(["raw", "wrapped"])("reports a temporary %s read failure as a server error", async (kind) => {
    const session = await projectSessionRegistry.openLocal(file);
    storageHooks.beforeSnapshotOpen = async () => {
      const cause = Object.assign(new Error("Temporary read failure"), { code: "EIO" });
      throw kind === "raw" ? cause : new ProjectPathError("Snapshot unavailable", { cause });
    };

    const response = await GET(getRequest(cookieFor(session.descriptor.sessionId)));

    expect(response.status).toBe(500);
    expect(response.headers.get("x-project-id")).toBe(session.projectId);
  });

  it.each(["directory", "missing"])("keeps the configured alias bound to its %s target on a failed read", async (kind) => {
    const alias = join(dir, "alias.json");
    symlinkSync(file, alias);
    process.env.PROJECT_PATH = alias;
    const revision = await currentRevision();
    rmSync(file);
    if (kind === "directory") mkdirSync(file);
    const request = getRequest();
    request.headers.set("if-none-match", revision);
    request.headers.set("x-project-id", currentProjectId!);
    const failed = await GET(request);
    expect(failed.status).toBe(kind === "directory" ? 422 : 404);
    expect(failed.headers.get("x-project-id")).toBe(currentProjectId);
    request.headers.set("x-project-id", "different");
    expect((await GET(request)).status).toBe(409);
  });

  it("checks a file link chain for a directory when the OS cannot follow it", async () => {
    const alias = join(dir, "alias.json");
    const middle = join(dir, "middle.json");
    symlinkSync(basename(file), middle, "file");
    symlinkSync(basename(middle), alias, "file");
    process.env.PROJECT_PATH = alias;
    const request = getRequest();
    request.headers.set("if-none-match", await currentRevision());
    request.headers.set("x-project-id", currentProjectId!);
    storageHooks.unreadableAliases.add(alias).add(middle);

    const unavailable = await GET(request);
    expect(unavailable.status).toBe(500);
    expect(unavailable.headers.get("x-project-id")).toBe(currentProjectId);
    rmSync(file);
    mkdirSync(file);
    const invalid = await GET(request);
    expect(invalid.status).toBe(422);
    expect(invalid.headers.get("x-project-id")).toBe(currentProjectId);
  });

  it.each([
    ["file", 500], ["directory", 422], ["missing", 404], ["missing folder", 404],
  ] as const)("fences an alias retargeted to a different path (%s)", async (kind, status) => {
    const alias = join(dir, "alias.json");
    symlinkSync(file, alias);
    process.env.PROJECT_PATH = alias;
    const request = getRequest();
    request.headers.set("if-none-match", await currentRevision());
    request.headers.set("x-project-id", currentProjectId!);
    const folder = join(dir, "other");
    mkdirSync(folder);
    const other = join(folder, "project.json");
    writeFileSync(other, JSON.stringify(validProject));
    const { projectId } = await projectSessionRegistry.openLocal(other);
    unlinkSync(alias);
    symlinkSync(other, alias, "file");
    if (kind !== "file") rmSync(other);
    if (kind === "directory") mkdirSync(other);
    if (kind === "missing folder") renameSync(folder, folder + ".moved");
    if (kind === "file" || kind === "directory") storageHooks.unreadableAliases.add(alias);

    expect((await GET(request)).status).toBe(409);
    request.headers.set("x-project-id", projectId);
    const current = await GET(request);
    expect(current.status).toBe(status);
    expect(current.headers.get("x-project-id")).toBe(projectId);
  });

  it.skipIf(process.platform === "win32")("does not attribute a broken parent traversal to an existing file", async () => {
    const alias = join(dir, "alias.json");
    symlinkSync(file, alias);
    process.env.PROJECT_PATH = alias;
    await currentRevision();
    const other = join(dir, "other.json");
    writeFileSync(other, JSON.stringify(validProject));
    const { projectId } = await projectSessionRegistry.openLocal(other);
    unlinkSync(alias);
    symlinkSync("missing/../other.json", alias);
    const request = getRequest();
    request.headers.set("x-project-id", projectId);
    const response = await GET(request);
    expect(response.status).toBe(404);
    expect(response.headers.has("x-project-id")).toBe(false);
  });

  it("identifies a removed configured folder without assigning its ID to another path", async () => {
    const folder = join(dir, "nested");
    mkdirSync(folder);
    const path = join(folder, "app-store-screenshots.json");
    renameSync(file, path);
    process.env.PROJECT_PATH = path;
    const revision = await currentRevision();
    renameSync(folder, folder + ".moved");
    const request = getRequest();
    request.headers.set("if-none-match", revision);
    request.headers.set("x-project-id", currentProjectId!);
    const missing = await GET(request);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("x-project-id")).toBe(currentProjectId);
    process.env.PROJECT_PATH = join(dir, "other", "app-store-screenshots.json");
    expect((await GET(request)).headers.get("x-project-id")).not.toBe(currentProjectId);
  });

  it("returns the ETag for canonical target bytes through a symlink project path", async () => {
    const alias = join(dir, "project-alias.json");
    const bytes = `${JSON.stringify(validProject, null, 4)}\n`;
    writeFileSync(file, bytes);
    const directResponse = await GET(getRequest());
    const directProjectId = directResponse.headers.get("x-project-id");
    symlinkSync(file, alias);
    process.env.PROJECT_PATH = alias;

    const res = await GET(getRequest());

    expect(res.status).toBe(200);
    expect(res.headers.get("etag")).toBe(quotedRevision(bytes));
    expect(res.headers.get("x-project-id")).toBe(directProjectId);
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(realpathSync(alias)).toBe(realpathSync(file));
  });
});

describe("PUT /api/project", () => {
  it("blocks editor saves while capture-import recovery is malformed", async () => {
    const revision = await currentRevision();
    const exact = readFileSync(file, "utf8");
    writeFileSync(captureImportIntentPath(file), "{}\n");
    const next = structuredClone(validProject);
    next.meta.name = "Blocked";

    const response = await PUT(putRequest(next, revision));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringMatching(/invalid capture import recovery intent/i),
    });
    expect(readFileSync(file, "utf8")).toBe(exact);
  });

  it("rejects a stale-tab identity before parsing and preserves matching-revision project bytes", async () => {
    const first = await projectSessionRegistry.openLocal(file);
    const secondDir = await makeTempRoot("proj-second-");
    const secondFile = join(secondDir, "app-store-screenshots.json");
    writeFileSync(secondFile, JSON.stringify(validProject));
    const second = await projectSessionRegistry.openLocal(secondFile);
    const firstResponse = await GET(getRequest(cookieFor(first.descriptor.sessionId)));
    const secondBefore = readFileSync(secondFile);
    expect(firstResponse.headers.get("etag")).toBe(quotedRevision(secondBefore));

    const staleProject = structuredClone(validProject);
    staleProject.meta.name = "Stale A edit";
    const stale = await PUT(new Request("http://x/api/project", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "if-match": firstResponse.headers.get("etag")!,
        "x-project-id": first.projectId,
        cookie: cookieFor(second.descriptor.sessionId),
      },
      body: JSON.stringify(staleProject),
    }));

    expect(stale.status).toBe(409);
    await expect(stale.json()).resolves.toMatchObject({ error: expect.stringMatching(/project/i) });
    expect(readFileSync(secondFile)).toEqual(secondBefore);

    const malformed = await PUT(new Request("http://x/api/project", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "if-match": firstResponse.headers.get("etag")!,
        "x-project-id": first.projectId,
        cookie: cookieFor(second.descriptor.sessionId),
      },
      body: "not JSON",
    }));
    expect(malformed.status).toBe(409);
  });

  it("requires the project identity returned by GET before accepting a write", async () => {
    const revision = await currentRevision();
    const before = readFileSync(file);
    const next = structuredClone(validProject);
    next.meta.name = "Missing identity";

    const response = await PUT(putRequest(next, revision, ""));

    expect(response.status).toBe(428);
    expect(readFileSync(file)).toEqual(before);
  });

  it("fences a truncated selected file before parsing and never writes to the configured project", async () => {
    const secondDir = await makeTempRoot("proj-second-");
    const secondFile = join(secondDir, "app-store-screenshots.json");
    const secondProject = structuredClone(validProject);
    secondProject.meta.name = "Second";
    writeFileSync(secondFile, JSON.stringify(secondProject));
    const second = await projectSessionRegistry.openLocal(secondFile);
    const firstBefore = readFileSync(file);
    const cookie = cookieFor(second.descriptor.sessionId);
    const editorRevision = (await GET(getRequest(cookie))).headers.get("etag")!;
    const truncated = "{";
    writeFileSync(secondFile, truncated);
    const save = (revision: string) => {
      const request = putRequest(secondProject, revision, second.projectId);
      request.headers.set("cookie", cookie);
      return PUT(request);
    };

    const stale = await save(editorRevision);

    expect(stale.status).toBe(412);
    expect(stale.headers.get("etag")).toBe(quotedRevision(truncated));
    expect((await save(quotedRevision(truncated))).status).toBe(422);
    expect(readFileSync(file)).toEqual(firstBefore);
    expect(readFileSync(secondFile, "utf8")).toBe(truncated);
  });

  it.each(["managed session", "managed recovery", "configured local"])(
    "preserves revision and identity checks for a truncated %s document",
    async (source) => {
      let projectPath = file;
      let cookie: string | undefined;
      let sessionId: string | undefined;
      if (source !== "configured local") {
        const { project, repository, config } = await managedProjectFixture();
        vi.stubEnv("SCREENSHOT_STUDIO_DATA_ROOT", config.root);
        const open = repository.open.bind(repository);
        vi.spyOn(ManagedProjectRepository.prototype, "open").mockImplementation(open);
        projectPath = project.projectPath;
        if (source === "managed session") {
          sessionId = (await projectSessionRegistry.openManaged(project.id)).descriptor.sessionId;
          cookie = cookieFor(sessionId);
        } else {
          cookie = `screenshot_studio_managed_project=${project.id}`;
        }
      }
      const initial = await GET(getRequest(cookie));
      expect(initial.status).toBe(200);
      const projectId = initial.headers.get("x-project-id")!;
      const editorRevision = initial.headers.get("etag")!;
      const original = readFileSync(projectPath);
      writeFileSync(projectPath, "{");
      const save = (revision: string, expectedId = projectId) => {
        const request = putRequest(validProject, revision, expectedId);
        if (cookie) request.headers.set("cookie", cookie);
        return PUT(request);
      };

      expect((await GET(getRequest(cookie))).status).toBe(422);
      const wrongProject = await save(editorRevision, "other-project");
      expect(wrongProject.status).toBe(409);
      expect(wrongProject.headers.has("etag")).toBe(false);
      const stale = await save(editorRevision);
      expect(stale.status).toBe(412);
      expect(stale.headers.get("etag")).toBe(quotedRevision("{"));
      expect((await save(quotedRevision("{"))).status).toBe(422);
      expect(readFileSync(projectPath, "utf8")).toBe("{");
      if (sessionId) expect(projectSessionRegistry.peek(sessionId)?.projectId).toBe(projectId);
      writeFileSync(projectPath, original);
      expect((await GET(getRequest(cookie))).status).toBe(200);
    },
  );

  it("returns 428 without changing bytes when If-Match is missing", async () => {
    const before = readFileSync(file);
    const next = structuredClone(validProject);
    next.meta.name = "Renamed";

    const res = await PUT(putRequest(next));

    expect(res.status).toBe(428);
    await expect(res.json()).resolves.toMatchObject({ error: expect.any(String) });
    expect(readFileSync(file)).toEqual(before);
  });

  it("writes with the GET ETag and returns the validated project with its new ETag", async () => {
    const revision = await currentRevision();
    const next = structuredClone(validProject);
    next.meta.name = "Renamed";

    const res = await PUT(putRequest(next, revision));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      layouts: [{ id: "primary", mode: "isolated" }],
      meta: { name: "Renamed", schemaVersion: 1 },
    });
    const persistedBytes = readFileSync(file);
    expect(res.headers.get("etag")).toBe(quotedRevision(persistedBytes));
    expect(res.headers.get("etag")).not.toBe(revision);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      layouts: [{ id: "primary", mode: "isolated" }],
      meta: { name: "Renamed", schemaVersion: 1 },
    });
  });

  it("accepts one writer per revision across repeated bursts and allows a stale client to recover", async () => {
    const staleRevision = await currentRevision();
    let revision = staleRevision;
    for (let round = 0; round < 3; round += 1) {
      const candidates = Array.from({ length: 12 }, (_, index) => ({
        ...validProject,
        meta: { ...validProject.meta, name: `Round ${round} writer ${index}` },
      }));
      const results = await Promise.all(candidates.map((candidate) => PUT(putRequest(candidate, revision))));
      expect(results.map((result) => result.status).sort()).toEqual([200, ...Array(11).fill(412)]);
      const winnerIndex = results.findIndex((result) => result.status === 200);
      const bytes = readFileSync(file);
      revision = quotedRevision(bytes);
      expect(JSON.parse(bytes.toString())).toMatchObject(candidates[winnerIndex]!);
      for (const result of results) {
        expect(result.headers.get("etag")).toBe(revision);
      }
      expect(await currentRevision()).toBe(revision);
    }

    const recovered = { ...validProject, meta: { ...validProject.meta, name: "Recovered client" } };
    const before = readFileSync(file);
    expect((await PUT(putRequest(recovered, staleRevision))).status).toBe(412);
    expect(readFileSync(file)).toEqual(before);
    expect((await PUT(putRequest(recovered, await currentRevision()))).status).toBe(200);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject(recovered);
  }, DURABLE_SCENARIO_TIMEOUT_MS);

  it("writes through a symlink project path without replacing the symlink", async () => {
    const alias = join(dir, "project-alias.json");
    symlinkSync(file, alias);
    process.env.PROJECT_PATH = alias;
    const revision = await currentRevision();
    const next = structuredClone(validProject);
    next.meta.name = "Renamed through alias";

    const res = await PUT(putRequest(next, revision));

    expect(res.status).toBe(200);
    expect(lstatSync(alias).isSymbolicLink()).toBe(true);
    expect(realpathSync(alias)).toBe(realpathSync(file));
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      meta: { name: "Renamed through alias" },
    });
  });

  it("returns 412 and preserves a newer CLI snapshot byte-for-byte", async () => {
    const editorRevision = await currentRevision();
    const cliProject = structuredClone(validProject);
    cliProject.meta.name = "CLI change";
    const cliBytes = `${JSON.stringify(cliProject, null, 2)}\n`;
    writeFileSync(file, cliBytes);
    const editorProject = structuredClone(validProject);
    editorProject.meta.name = "Stale editor change";

    const res = await PUT(putRequest(editorProject, editorRevision));

    const actualRevision = quotedRevision(cliBytes);
    expect(res.status).toBe(412);
    await expect(res.json()).resolves.toEqual({
      error: expect.any(String),
      expectedRevision: editorRevision,
      actualRevision,
    });
    expect(readFileSync(file, "utf8")).toBe(cliBytes);
  });

  it("returns 412 when an atomic CLI-style write lands after If-Match comparison", async () => {
    const editorRevision = await currentRevision();
    const cliProject = structuredClone(validProject);
    cliProject.meta.name = "Post-compare CLI change";
    const cliBytes = `${JSON.stringify(cliProject, null, 2)}\n`;
    const editorProject = structuredClone(validProject);
    editorProject.meta.name = "Editor loser";
    storageHooks.beforeDestinationRevalidation = async (projectPath) => {
      const cliStage = join(dir, ".cli-stage.tmp");
      writeFileSync(cliStage, cliBytes);
      renameSync(cliStage, projectPath);
    };

    const res = await PUT(putRequest(editorProject, editorRevision));

    expect(res.status).toBe(412);
    await expect(res.json()).resolves.toEqual({
      error: expect.any(String),
      expectedRevision: editorRevision,
      actualRevision: quotedRevision(cliBytes),
    });
    expect(readFileSync(file, "utf8")).toBe(cliBytes);
  });

  it("returns structured JSON for a hard-linked project path", async () => {
    const hardLink = join(dir, "hard-link.json");
    linkSync(file, hardLink);
    process.env.PROJECT_PATH = hardLink;
    const before = readFileSync(file);
    const next = structuredClone(validProject);
    next.meta.name = "Rejected";

    const res = await PUT(putRequest(next, quotedRevision(before)));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/hard links/i) });
    expect(readFileSync(file)).toEqual(before);
  });

  it("returns structured JSON for a directory project path", async () => {
    process.env.PROJECT_PATH = dir;
    const before = readFileSync(file);
    const next = structuredClone(validProject);
    next.meta.name = "Rejected";

    const res = await PUT(putRequest(next, quotedRevision(before)));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ error: expect.stringMatching(/regular file/i) });
    expect(readFileSync(file)).toEqual(before);
  });

  it("returns structured JSON when the destination becomes a symlink before commit", async () => {
    const editorRevision = await currentRevision();
    const displaced = join(dir, "displaced.json");
    const outside = join(dir, "outside.json");
    const outsideBytes = `${JSON.stringify(validProject, null, 2)}\n`;
    writeFileSync(outside, outsideBytes);
    storageHooks.beforeDestinationRevalidation = async (projectPath) => {
      renameSync(projectPath, displaced);
      symlinkSync(outside, projectPath);
    };
    const next = structuredClone(validProject);
    next.meta.name = "Rejected";

    const res = await PUT(putRequest(next, editorRevision));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: expect.stringMatching(/symbolic link|no.follow/i),
    });
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(readFileSync(outside, "utf8")).toBe(outsideBytes);
  });

  it("rejects an invalid project with 400 and does not write", async () => {
    const revision = await currentRevision();
    const res = await PUT(putRequest({ meta: { name: "" } }, revision));
    expect(res.status).toBe(400);
    // original file untouched
    expect(JSON.parse(readFileSync(file, "utf8")).meta.name).toBe("T");
  });
});
