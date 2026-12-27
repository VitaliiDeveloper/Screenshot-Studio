// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { migrateActiveProject, readProjectMigrationNotice } from "./project-migration-client";

const plan = { fromVersion: 0, toVersion: 1, steps: [{ from: 0, to: 1, description: "Rename a field" }] };
const headers = { etag: '"revision-0"', "x-project-id": "project-1" };

describe("project migration client", () => {
  it("reads the notice of an older project and leaves the body for the caller", async () => {
    const response = Response.json(
      { error: "This project uses schema version 0.", code: "project-migration-required", migration: plan },
      { status: 422, headers },
    );

    await expect(readProjectMigrationNotice(response)).resolves.toEqual({
      projectId: "project-1",
      revision: '"revision-0"',
      plan,
      message: "This project uses schema version 0.",
    });
    expect(response.bodyUsed).toBe(false);
  });

  it.each([
    ["an invalid project", Response.json({ error: "Invalid project JSON" }, { status: 422, headers })],
    ["a malformed plan", Response.json({ code: "project-migration-required", migration: { fromVersion: "0" } }, { status: 422, headers })],
    ["a notice without its revision", Response.json({ code: "project-migration-required", migration: plan }, { status: 422 })],
    ["a loaded project", Response.json({}, { headers })],
  ])("finds no notice in %s", async (_case, response) => {
    await expect(readProjectMigrationNotice(response)).resolves.toBeNull();
  });

  it("posts the update fenced to the revision and project the dialog showed", async () => {
    const fetchImpl = vi.fn(async () => Response.json({ migrated: true }));

    await expect(migrateActiveProject({ projectId: "project-1", revision: '"revision-0"' }, fetchImpl))
      .resolves.toBe("migrated");
    expect(fetchImpl).toHaveBeenCalledWith("/api/project/migrate", {
      method: "POST",
      headers: { "if-match": '"revision-0"', "x-project-id": "project-1" },
    });
  });

  it("reports a file that changed meanwhile, and fails on any other refusal", async () => {
    const notice = { projectId: "project-1", revision: '"revision-0"' };

    await expect(migrateActiveProject(notice, vi.fn(async () => new Response(null, { status: 412 }))))
      .resolves.toBe("changed");
    await expect(migrateActiveProject(notice, vi.fn(async () => Response.json(
      { error: "An agent is editing this project" },
      { status: 423 },
    )))).rejects.toThrow("An agent is editing this project");
  });
});
