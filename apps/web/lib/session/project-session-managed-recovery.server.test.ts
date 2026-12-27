// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { StorageLockTimeoutError } from "@web/lib/storage-lock.server.js";
import {
  NoActiveProjectError,
  PROJECT_SESSION_COOKIE,
  ProjectSessionRegistry,
  resolveActiveProjectSession,
  withExistingProjectSessionReadOnly,
} from "./project-session.server.js";
import { createStubLocalSource, createStubManagedSource } from "./project-session-test-fixtures.js";

describe("ProjectSessionRegistry managed recovery", () => {
  it("scopes cookie-only cancellation to the original session and invalidation to the project", () => {
    const registry = new ProjectSessionRegistry();
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const anonymous = registry.beginRecovery(projectId, null);
    const expired = registry.beginRecovery(projectId, "expired");
    const other = registry.beginRecovery("project_cccccccccccccccccccccccccccccccc", null);

    registry.cancelRecovery(projectId, null);
    expect(anonymous.signal.aborted).toBe(true);
    expect(expired.signal.aborted).toBe(false);

    registry.invalidateManagedProject(projectId);
    expect(expired.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
  });

  it("rehydrates a managed session from its recovery hint after registry loss", async () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const managedSource = createStubManagedSource();
    const restartedRegistry = new ProjectSessionRegistry({
      createSessionId: () => "recovered-session",
      managedSource,
    });

    const recovered = await resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      { headers: { cookie: `screenshot_studio_managed_project=${projectId}` } },
    ), { registry: restartedRegistry, configuredPath: () => null });

    expect(managedSource.open).toHaveBeenCalledWith(projectId);
    expect(recovered).toMatchObject({
      projectId,
      descriptor: {
        sessionId: "recovered-session",
        sourceKind: "managed-project",
      },
    });
  });

  it("treats a stale managed recovery hint as no active project", async () => {
    const restartedRegistry = new ProjectSessionRegistry({
      createSessionId: () => "unused-session",
      managedSource: createStubManagedSource(),
    });

    await expect(resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        },
      },
    ), { registry: restartedRegistry, configuredPath: () => null }))
      .rejects.toBeInstanceOf(NoActiveProjectError);
  });

  it("recognizes a stale managed recovery hint across development module reloads", async () => {
    const reloadedNotFound = new Error("Managed project does not exist");
    reloadedNotFound.name = "ManagedProjectNotFoundError";
    const restartedRegistry = new ProjectSessionRegistry({
      createSessionId: () => "unused-session",
      managedSource: {
        kind: "managed-project",
        open: vi.fn(async () => { throw reloadedNotFound; }),
      },
    });

    await expect(resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=project_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        },
      },
    ), { registry: restartedRegistry, configuredPath: () => null }))
      .rejects.toBeInstanceOf(NoActiveProjectError);
  });

  it("does not replace a managed project with a configured local project after a recovery failure", async () => {
    const localSource = createStubLocalSource();
    const restartedRegistry = new ProjectSessionRegistry({
      createSessionId: () => "unused-session",
      localSource,
      managedSource: {
        kind: "managed-project",
        open: vi.fn(async () => { throw new Error("Managed catalog is unreadable"); }),
      },
    });

    await expect(resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: "screenshot_studio_managed_project=project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
      },
    ), { registry: restartedRegistry, configuredPath: () => "configured-project" }))
      .rejects.toThrow("Unable to reopen the managed project");
    expect(localSource.open).not.toHaveBeenCalled();
  });

  it("ignores malformed managed recovery hints", async () => {
    const managedSource = createStubManagedSource();
    const restartedRegistry = new ProjectSessionRegistry({
      createSessionId: () => "unused-session",
      managedSource,
    });

    await expect(resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      { headers: { cookie: "screenshot_studio_managed_project=../../private" } },
    ), { registry: restartedRegistry, configuredPath: () => null }))
      .rejects.toBeInstanceOf(NoActiveProjectError);
    expect(managedSource.open).not.toHaveBeenCalled();
  });

  it("keeps a live local session ahead of any stale managed recovery hint", async () => {
    const managedSource = createStubManagedSource();
    const registry = new ProjectSessionRegistry({
      createSessionId: () => "local-session",
      localSource: createStubLocalSource(),
      managedSource,
    });
    const local = await registry.openLocal("local-project");

    const resolved = await resolveActiveProjectSession(new Request(
      "http://localhost/api/project-session",
      {
        headers: {
          cookie: [
            "screenshot_studio_project_session=local-session",
            "screenshot_studio_managed_project=project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          ].join("; "),
        },
      },
    ), { registry, configuredPath: () => null });

    expect(resolved).toBe(local);
    expect(managedSource.open).not.toHaveBeenCalled();
  });

  describe("when revalidating a managed session fails", () => {
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const request = new Request("http://localhost/api/project-archive", {
      headers: { cookie: `${PROJECT_SESSION_COOKIE}=managed-session` },
    });

    async function openedRegistry() {
      const managedSource = createStubManagedSource();
      const registry = new ProjectSessionRegistry({ createSessionId: () => "managed-session", managedSource });
      await registry.openManaged(projectId);
      return { registry, managedSource };
    }

    it("keeps the session after a lock timeout so a later read-only route works", async () => {
      const { registry, managedSource } = await openedRegistry();
      managedSource.open.mockRejectedValueOnce(new StorageLockTimeoutError("Timed out"));
      const operation = vi.fn(async () => new Response("reached"));

      const busy = await withExistingProjectSessionReadOnly(request, operation, { registry });

      expect(busy.status).toBe(423);
      expect(operation).not.toHaveBeenCalled();
      expect(registry.peek("managed-session")).toBeDefined();

      const retried = await withExistingProjectSessionReadOnly(request, operation, { registry });

      expect(retried.status).toBe(200);
      expect(operation).toHaveBeenCalledOnce();
    });

    it("keeps the session when the timeout comes from another route bundle's error class", async () => {
      const { registry, managedSource } = await openedRegistry();
      class ForeignCopy extends Error { override name = StorageLockTimeoutError.name; }
      managedSource.open.mockRejectedValueOnce(new ForeignCopy("Timed out"));

      await expect(resolveActiveProjectSession(request, { registry, configuredPath: () => null }))
        .rejects.toThrow("Unable to reopen the managed project");

      expect(registry.peek("managed-session")).toBeDefined();
    });

    it("does not invalidate a replacement session when the old read fails", async () => {
      const { registry, managedSource } = await openedRegistry();
      managedSource.open.mockImplementationOnce(async () => {
        registry.close("managed-session", projectId);
        await registry.openManaged(projectId);
        throw new Error("Old read failed");
      });
      const operation = vi.fn(async () => new Response("reached"));

      const response = await withExistingProjectSessionReadOnly(request, operation, { registry });

      expect(response.status).toBe(409);
      expect(registry.peek("managed-session")).toBeDefined();
      expect(operation).not.toHaveBeenCalled();
    });

    it("still invalidates the session after any other open failure", async () => {
      const { registry, managedSource } = await openedRegistry();
      managedSource.open.mockRejectedValueOnce(new Error("Managed catalog is unreadable"));
      const operation = vi.fn(async () => new Response("reached"));

      const failed = await withExistingProjectSessionReadOnly(request, operation, { registry });

      expect(failed.status).toBe(500);
      expect(registry.peek("managed-session")).toBeUndefined();
      expect(operation).not.toHaveBeenCalled();
    });
  });
});
