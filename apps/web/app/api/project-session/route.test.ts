// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ManagedProjectNotFoundError } from "@web/lib/managed-projects/managed-project-repository.server.js";
import {
  ProjectSessionRegistry,
} from "@web/lib/session/project-session.server.js";
import {
  handleProjectSessionDelete,
  handleProjectSessionGet,
} from "./handler.js";
import { createStubManagedSource } from "@web/lib/session/project-session-test-fixtures.js";
import * as projectSessionRoute from "./route.js";

afterEach(removeTempRoots);

async function createProject(name: string): Promise<string> {
  const root = await makeTempRoot("project-session-route-");
  const path = join(root, "app-store-screenshots.json");
  await writeFile(path, JSON.stringify({
    meta: { name, schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "primary",
    layouts: [{
      id: "primary",
      name: "Primary",
      mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        artboard: { width: 660, height: 1434 },
        background: { type: "solid", color: "#000000" },
        elements: [],
      }],
    }],
  }));
  return path;
}

function dependencies() {
  return {
    registry: new ProjectSessionRegistry({ createSessionId: () => "session-1" }),
    configuredPath: () => null,
    recentProjects: { record: async () => undefined },
  };
}

describe("project session route handlers", () => {
  it("does not expose browser local-path activation", () => {
    expect("POST" in projectSessionRoute).toBe(false);
    expect("DELETE" in projectSessionRoute).toBe(true);
  });

  it("returns a cookie-neutral 204 when a fresh client has no active or configured project", async () => {
    const response = await handleProjectSessionGet(
      new Request("http://localhost/api/project-session"),
      dependencies(),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("expires a stale managed recovery hint that cannot be reopened", async () => {
    const response = await handleProjectSessionGet(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        },
      },
    ), {
      registry: new ProjectSessionRegistry({
        createSessionId: () => "unused-session",
        managedSource: {
          kind: "managed-project",
          open: async () => { throw new ManagedProjectNotFoundError(); },
        },
      }),
      configuredPath: () => null,
      recentProjects: { record: async () => undefined },
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie") ?? "").toContain(
      "screenshot_studio_managed_project=;",
    );
    expect(response.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("expires a malformed managed recovery hint", async () => {
    const response = await handleProjectSessionGet(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=../../private",
        },
      },
    ), dependencies());

    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie") ?? "").toContain(
      "screenshot_studio_managed_project=;",
    );
    expect(response.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("retains the recovery hint when reopening fails for a reason other than missing", async () => {
    const response = await handleProjectSessionGet(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
      },
    ), {
      registry: new ProjectSessionRegistry({
        createSessionId: () => "unused-session",
        managedSource: {
          kind: "managed-project",
          open: async () => {
            throw new Error("EACCES: lstat '/private/managed-root/catalog.json'");
          },
        },
      }),
      configuredPath: () => null,
      recentProjects: { record: async () => undefined },
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(response.json()).resolves.toEqual({
      error: "Unable to reopen the managed project",
    });
  });

  it("leaves stale selection cookie-neutral and bootstraps an explicit configured path", async () => {
    const projectPath = await createProject("Launcher");
    const registry = new ProjectSessionRegistry({ createSessionId: () => "session-1" });
    const stale = await handleProjectSessionGet(new Request(
      "http://localhost/api/project-session",
      { headers: { cookie: "screenshot_studio_project_session=missing" } },
    ), { registry, configuredPath: () => null, recentProjects: { record: async () => undefined } });

    expect(stale.status).toBe(204);
    expect(stale.headers.get("set-cookie")).toBeNull();

    const configured = await handleProjectSessionGet(
      new Request("http://localhost/api/project-session"),
      { registry, configuredPath: () => projectPath, recentProjects: { record: async () => undefined } },
    );
    expect(configured.status).toBe(200);
    expect(configured.headers.get("x-project-id")).toBeTruthy();
    expect(configured.headers.get("set-cookie")).toContain(
      "screenshot_studio_project_session=session-1",
    );
    expect(configured.headers.get("set-cookie")).toContain(
      "screenshot_studio_managed_project=;",
    );
  });

  it("durably records a successfully resolved source without letting history failure block activation", async () => {
    const projectPath = await createProject("Recorded local source");
    const registry = new ProjectSessionRegistry({ createSessionId: () => "session-recorded" });
    const record = vi.fn(async () => { throw new Error("recent history unavailable"); });

    const response = await handleProjectSessionGet(
      new Request("http://localhost/api/project-session"),
      { registry, configuredPath: () => projectPath, recentProjects: { record } },
    );

    expect(response.status).toBe(200);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({
      descriptor: expect.objectContaining({ sourceKind: "local-file" }),
    }));
    expect(response.headers.get("set-cookie")).toContain(
      "screenshot_studio_project_session=session-recorded",
    );
  });

  it("does not send cookies if a recovered session closes while recording history", async () => {
    const registry = new ProjectSessionRegistry({ managedSource: createStubManagedSource() });
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const url = "http://localhost/api/project-session";
    const cookie = `screenshot_studio_managed_project=${projectId}`;
    const response = await handleProjectSessionGet(new Request(url, { headers: { cookie } }), {
      registry,
      recentProjects: { record: async () => {
        await handleProjectSessionDelete(new Request(url, {
          method: "DELETE", headers: { cookie, "x-project-id": projectId },
        }), { registry });
      } },
    });

    expect(response.status).toBe(409);
    expect(response.headers.has("set-cookie")).toBe(false);
  });

  it("does not re-add an active project to recents during an ordinary session lookup", async () => {
    const projectPath = await createProject("Removed active recent");
    const registry = new ProjectSessionRegistry({ createSessionId: () => "session-existing" });
    await registry.openLocal(projectPath);
    const record = vi.fn(async () => undefined);

    const response = await handleProjectSessionGet(new Request(
      "http://localhost/api/project-session",
      { headers: { cookie: "screenshot_studio_project_session=session-existing" } },
    ), { registry, configuredPath: () => null, recentProjects: { record } });

    expect(response.status).toBe(200);
    expect(record).not.toHaveBeenCalled();
  });

  it("rehydrates a managed project and refreshes both activation cookies", async () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const registry = new ProjectSessionRegistry({
      createSessionId: () => "recovered-session",
      managedSource: {
        kind: "managed-project",
        open: async (requestedId: string) => ({
          name: "Recovered",
          projectId: requestedId,
          projectPath: "/private/managed/app-store-screenshots.json",
          capabilities: {
            writeInPlace: true,
            revealLocation: false,
            watchExternalChanges: false,
            nativePicker: false,
            projectLocalResources: true,
            exportProjectArchive: true,
        deleteProjectPermanently: true,
          },
        }),
      },
    });

    const response = await handleProjectSessionGet(new Request(
      "https://localhost/api/project-session",
      { headers: { cookie: `screenshot_studio_managed_project=${projectId}` } },
    ), { registry, configuredPath: () => null, recentProjects: { record: async () => undefined } });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-project-id")).toBe(projectId);
    expect(response.headers.get("set-cookie")).toContain(
      "screenshot_studio_project_session=recovered-session",
    );
    expect(response.headers.get("set-cookie")).toContain(
      `screenshot_studio_managed_project=${projectId}`,
    );
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });

  it("fences a close against the managed recovery cookie after a restart without reopening it", async () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const managedSource = createStubManagedSource();
    const registry = new ProjectSessionRegistry({ managedSource });
    const cookie = `screenshot_studio_project_session=expired; screenshot_studio_managed_project=${projectId}`;
    const close = (expectedId: string) => handleProjectSessionDelete(new Request(
      "http://localhost/api/project-session",
      { method: "DELETE", headers: { cookie, "x-project-id": expectedId } },
    ), { registry });

    const stale = await close("project_cccccccccccccccccccccccccccccccc");
    expect(stale.status).toBe(409);
    expect(stale.headers.has("set-cookie")).toBe(false);

    const matching = await close(projectId);
    expect(matching.status).toBe(204);
    expect(matching.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(managedSource.open).not.toHaveBeenCalled();
  });

  it("cancels a pending cookie recovery on close without blocking a later open", async () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const registry = new ProjectSessionRegistry({ managedSource: createStubManagedSource() });
    const url = "http://localhost/api/project-session";
    const cookie = `screenshot_studio_project_session=expired; screenshot_studio_managed_project=${projectId}`;
    const record = vi.fn(async () => undefined);
    const pending = handleProjectSessionGet(new Request(url, { headers: { cookie } }), {
      registry, recentProjects: { record },
    });
    const closed = await handleProjectSessionDelete(new Request(url, {
      method: "DELETE", headers: { cookie, "x-project-id": projectId },
    }), { registry });
    const response = await pending;

    expect(closed.status).toBe(204);
    expect(response.status).toBe(409);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(record).not.toHaveBeenCalled();
    expect(registry.invalidateManagedProject(projectId)).toBe(0);
    expect((await registry.openManaged(projectId)).projectId).toBe(projectId);
  });

  it("cancels a burst of stale recoveries without interrupting an unrelated managed project", async () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const managedSource = createStubManagedSource();
    const registry = new ProjectSessionRegistry({ managedSource });
    const url = "http://localhost/api/project-session";
    const cookie = `screenshot_studio_project_session=expired; screenshot_studio_managed_project=${projectId}`;
    const recover = (recoveryCookie = cookie) => handleProjectSessionGet(new Request(url, { headers: { cookie: recoveryCookie } }), {
      registry, recentProjects: { record: async () => undefined },
    });
    const opened = await managedSource.open(projectId);
    let resume!: () => void;
    const delayed = new Promise<void>((resolve) => { resume = resolve; });

    const first = recover();
    const pending = Array.from({ length: 24 }, () => {
      managedSource.open.mockReturnValueOnce(delayed.then(() => opened));
      return recover();
    });
    const otherProjectId = "project_cccccccccccccccccccccccccccccccc";
    const otherCookie = `screenshot_studio_project_session=other-expired; screenshot_studio_managed_project=${otherProjectId}`;
    const other = await recover(otherCookie);
    expect(other.status).toBe(200);
    const otherSessionId = (await other.json()).sessionId;
    const { sessionId } = await (await first).json();
    const closed = await handleProjectSessionDelete(new Request(url, {
      method: "DELETE",
      headers: { cookie: `screenshot_studio_project_session=${sessionId}`, "x-project-id": projectId },
    }), { registry });
    resume();
    const responses = await Promise.all(pending);

    expect(closed.status).toBe(204);
    for (const response of responses) {
      expect(response.status).toBe(409);
      expect(response.headers.has("set-cookie")).toBe(false);
    }
    expect(registry.invalidateManagedProject(projectId)).toBe(0);
    expect(registry.peek(otherSessionId)?.projectId).toBe(otherProjectId);
    const reopened = await registry.openManaged(projectId);
    expect(reopened.descriptor.sessionId).not.toBe(sessionId);
    expect(registry.peek(otherSessionId)?.projectId).toBe(otherProjectId);
  });

  it("does not restore a managed session closed while GET revalidates it", async () => {
    const registry = new ProjectSessionRegistry({ managedSource: createStubManagedSource() });
    const session = await registry.openManaged("project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const { sessionId } = session.descriptor;
    const url = "http://localhost/api/project-session";
    const cookie = `screenshot_studio_project_session=${sessionId}; screenshot_studio_managed_project=${session.projectId}`;

    const pending = handleProjectSessionGet(new Request(url, { headers: { cookie } }), { registry });
    const closed = await handleProjectSessionDelete(new Request(url, {
      method: "DELETE",
      headers: { cookie, "x-project-id": session.projectId },
    }), { registry });
    const response = await pending;

    expect(closed.status).toBe(204);
    expect(response.status).toBe(409);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(registry.peek(sessionId)).toBeUndefined();
    expect(await registry.openManaged(session.projectId)).not.toBe(session);
  });

  it("closes only the identity-fenced active session and expires its cookie", async () => {
    const firstPath = await createProject("First");
    const secondPath = await createProject("Second");
    let nextSessionId = 0;
    const registry = new ProjectSessionRegistry({
      createSessionId: () => `session-${++nextSessionId}`,
    });
    const first = await registry.openLocal(firstPath);
    const second = await registry.openLocal(secondPath);

    const response = await handleProjectSessionDelete(new Request(
      "https://localhost/api/project-session",
      {
        method: "DELETE",
        headers: {
          cookie: `screenshot_studio_project_session=${first.descriptor.sessionId}`,
          "x-project-id": first.projectId,
        },
      },
    ), { registry, configuredPath: () => { throw new Error("must not bootstrap"); } });

    expect(response.status).toBe(204);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(response.headers.get("set-cookie")).toContain("Secure");
    expect(response.headers.get("set-cookie")).toContain(
      "screenshot_studio_managed_project=;",
    );
    expect(registry.get(first.descriptor.sessionId)).toBeUndefined();
    expect(registry.get(second.descriptor.sessionId)).toBe(second);
  });

  it("keeps the active session when the close project identity is missing or stale", async () => {
    const path = await createProject("Identity fence");
    const registry = new ProjectSessionRegistry({ createSessionId: () => "session-1" });
    const session = await registry.openLocal(path);
    const base = {
      method: "DELETE",
      headers: { cookie: "screenshot_studio_project_session=session-1" },
    };

    const missing = await handleProjectSessionDelete(
      new Request("http://localhost/api/project-session", base),
      { registry, configuredPath: () => null },
    );
    const stale = await handleProjectSessionDelete(new Request(
      "http://localhost/api/project-session",
      { ...base, headers: { ...base.headers, "x-project-id": "another-project" } },
    ), { registry, configuredPath: () => null });

    expect(missing.status).toBe(428);
    expect(stale.status).toBe(409);
    expect(registry.get(session.descriptor.sessionId)).toBe(session);
  });
});
