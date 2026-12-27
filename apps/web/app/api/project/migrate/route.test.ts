// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseProject, SCHEMA_VERSION } from "@screenshot-studio/core/model";
import { serializeProject } from "@screenshot-studio/core/storage";
import {
  DURABLE_SCENARIO_TIMEOUT_MS,
  makeTempRoot,
  pastVersionProject,
  removeTempRoots,
} from "@screenshot-studio/core/test-support";
import { GET } from "@web/app/api/project/route.js";
import { POST } from "./route.js";

// The production registry has no step yet, so both reads and the write get the artificial one.
vi.mock("@screenshot-studio/core/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@screenshot-studio/core/storage")>();
  const { TEST_PROJECT_MIGRATIONS } = await import("@screenshot-studio/core/test-support");
  return {
    ...actual,
    readMigratableProjectSnapshot: (path: string, options: Parameters<typeof actual.readMigratableProjectSnapshot>[1] = {}) =>
      actual.readMigratableProjectSnapshot(path, { ...options, migrations: TEST_PROJECT_MIGRATIONS }),
  };
});
vi.mock("@screenshot-studio/cli/project-migration-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@screenshot-studio/cli/project-migration-service")>();
  const { TEST_PROJECT_MIGRATIONS } = await import("@screenshot-studio/core/test-support");
  return {
    ...actual,
    migrateProjectFile: (path: string, options: Parameters<typeof actual.migrateProjectFile>[1] = {}) =>
      actual.migrateProjectFile(path, { ...options, migrations: TEST_PROJECT_MIGRATIONS }),
  };
});

const current = {
  meta: { name: "Shop", schemaVersion: SCHEMA_VERSION },
  fonts: [],
  preferredExportLayoutId: "main",
  layouts: [{
    id: "main",
    name: "Main",
    mode: "isolated",
    screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 660, height: 1434 },
      background: { type: "solid", color: "#000000" },
      elements: [],
    }],
  }],
};

let file: string;

function quotedRevision(bytes: string | Buffer): string {
  return `"${createHash("sha256").update(bytes).digest("hex")}"`;
}

function migrateRequest(headers: Record<string, string>): Request {
  return new Request("http://x/api/project/migrate", { method: "POST", headers });
}

async function notice(): Promise<{ revision: string; projectId: string; body: Record<string, unknown> }> {
  const response = await GET(new Request("http://x/api/project"));
  expect(response.status).toBe(422);
  return {
    revision: response.headers.get("etag")!,
    projectId: response.headers.get("x-project-id")!,
    body: await response.json() as Record<string, unknown>,
  };
}

beforeEach(async () => {
  file = join(await makeTempRoot("project-migrate-route-"), "app-store-screenshots.json");
  writeFileSync(file, `${JSON.stringify(pastVersionProject(current), null, 2)}\n`);
  process.env.PROJECT_PATH = file;
});

afterEach(async () => {
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

describe("project schema migration in the editor", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("answers an older project with its plan and revision instead of a migrated document", async () => {
    const before = readFileSync(file);

    const { revision, projectId, body } = await notice();

    expect(revision).toBe(quotedRevision(before));
    expect(projectId).toMatch(/^[0-9a-f]{64}$/);
    expect(body).toEqual({
      error: `This project uses schema version ${SCHEMA_VERSION - 1}. Update it to version ${SCHEMA_VERSION} to open it.`,
      code: "project-migration-required",
      migration: {
        fromVersion: SCHEMA_VERSION - 1,
        toVersion: SCHEMA_VERSION,
        steps: [{ from: SCHEMA_VERSION - 1, to: SCHEMA_VERSION, description: "Rename meta.title to meta.name" }],
      },
    });
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it("writes the migration the person confirmed, after which the project opens", async () => {
    const { revision, projectId } = await notice();

    const response = await POST(migrateRequest({ "if-match": revision, "x-project-id": projectId }));

    const written = readFileSync(file, "utf8");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ migrated: true, fromVersion: SCHEMA_VERSION - 1, toVersion: SCHEMA_VERSION });
    expect(response.headers.get("etag")).toBe(quotedRevision(written));
    expect(written).toBe(serializeProject(parseProject(current)));
    const reopened = await GET(new Request("http://x/api/project"));
    expect(reopened.status).toBe(200);
    expect((await reopened.json()).meta).toEqual({ name: "Shop", schemaVersion: SCHEMA_VERSION });
  });

  it("refuses a file that changed after the dialog read it, without writing", async () => {
    const { revision, projectId } = await notice();
    const changed = `${JSON.stringify(pastVersionProject({ ...current, meta: { ...current.meta, name: "Edited" } }))}\n`;
    writeFileSync(file, changed);

    const response = await POST(migrateRequest({ "if-match": revision, "x-project-id": projectId }));

    expect(response.status).toBe(412);
    expect(response.headers.get("etag")).toBe(quotedRevision(changed));
    expect(readFileSync(file, "utf8")).toBe(changed);
  });

  it.each([
    ["no If-Match", {}, 428],
    ["a weak If-Match", { "if-match": 'W/"abc"' }, 400],
    ["no project identity", { "if-match": '"abc"' }, 428],
    ["another project's identity", { "if-match": '"abc"', "x-project-id": "f".repeat(64) }, 409],
  ])("refuses %s before touching the file", async (_case, headers: Record<string, string>, status) => {
    const before = readFileSync(file);

    const response = await POST(migrateRequest(headers));

    expect(response.status).toBe(status);
    expect(readFileSync(file).equals(before)).toBe(true);
  });

  it("leaves a project that is already current as it is", async () => {
    const bytes = JSON.stringify(current);
    writeFileSync(file, bytes);
    const response = await GET(new Request("http://x/api/project"));
    const revision = response.headers.get("etag")!;

    const migrated = await POST(migrateRequest({ "if-match": revision, "x-project-id": response.headers.get("x-project-id")! }));

    expect(migrated.status).toBe(200);
    await expect(migrated.json()).resolves.toEqual({ migrated: false, fromVersion: null, toVersion: null });
    expect(migrated.headers.get("etag")).toBe(revision);
    expect(readFileSync(file, "utf8")).toBe(bytes);
  });
});
