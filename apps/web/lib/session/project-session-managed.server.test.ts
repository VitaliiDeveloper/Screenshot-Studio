// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ManagedProjectCatalogStore } from "@web/lib/managed-projects/managed-project-catalog.server.js";
import {
  ManagedProjectSourceAdapter,
  NoActiveProjectError,
  ProjectSessionRegistry,
  resolveActiveProjectSession,
} from "./project-session.server.js";
import {
  createStubLocalSource,
  createStubManagedSource,
} from "./project-session-test-fixtures.js";

afterEach(removeTempRoots);

describe("ProjectSessionRegistry managed sessions", () => {
  it("invalidates a cached managed session after permanent deletion is reserved", async () => {
    const root = await makeTempRoot("project-session-delete-");
    const { resolveManagedProjectStorageConfig } = await import("@web/lib/managed-projects/managed-project-config.server.js");
    const { ManagedProjectRepository } = await import("@web/lib/managed-projects/managed-project-repository.server.js");
    const repository = new ManagedProjectRepository(resolveManagedProjectStorageConfig({
      SCREENSHOT_STUDIO_DATA_ROOT: root,
    }));
    const stage = await repository.createStage();
    await writeFile(join(stage.path, "app-store-screenshots.json"), JSON.stringify({
      meta: { name: "Managed", schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "primary",
      layouts: [{ id: "primary", name: "Primary", mode: "isolated", screens: [{
        id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
        artboard: { width: 660, height: 1434 }, background: { type: "solid", color: "#000000" }, elements: [],
      }] }],
    }));
    const project = await repository.publishStage({ token: stage.token });
    const registry = new ProjectSessionRegistry({
      createSessionId: () => "managed-session",
      managedSource: new ManagedProjectSourceAdapter(repository),
    });
    const session = await registry.openManaged(project.id);
    const catalog = new ManagedProjectCatalogStore(repository.config);
    const priorEntry = (await catalog.read()).entries[0]!;
    const identity = await stat(project.projectDirectory, { bigint: true });
    await catalog.reserveDeletion({
      operationId: "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      operation: "delete",
      state: "reserved",
      projectId: project.id,
      lifecycleRevision: 1,
      statusSecretHash: "2".repeat(64),
      projectRevision: (await readProjectSnapshot(project.projectPath)).revision,
      priorEntry,
      sourceIdentity: { device: identity.dev.toString(), inode: identity.ino.toString() },
    });

    await expect(resolveActiveProjectSession(new Request("http://localhost", {
      headers: { cookie: `screenshot_studio_project_session=${session.descriptor.sessionId}` },
    }), { registry, configuredPath: () => null })).rejects.toBeInstanceOf(NoActiveProjectError);
    expect(registry.peek(session.descriptor.sessionId)).toBeUndefined();
  });

  it("invalidates only managed sessions for a deleted opaque project id", async () => {
    let nextSession = 0;
    const registry = new ProjectSessionRegistry({
      createSessionId: () => `session-${++nextSession}`,
      localSource: createStubLocalSource(),
      managedSource: createStubManagedSource(),
    });
    const managed = await registry.openManaged("project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    const local = await registry.openLocal("local-project");

    expect(registry.invalidateManagedProject(managed.projectId)).toBe(1);
    expect(registry.peek(managed.descriptor.sessionId)).toBeUndefined();
    expect(registry.peek(local.descriptor.sessionId)).toBe(local);
    expect(registry.invalidateManagedProject(managed.projectId)).toBe(0);
  });

  it("activates an imported managed record without reopening it or exposing its server path", async () => {
    const managedSource = createStubManagedSource();
    const registry = new ProjectSessionRegistry({
      createSessionId: () => "imported-session",
      managedSource,
    });

    const session = registry.openManagedRecord({
      id: "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      name: "Imported",
      projectDirectory: "/private/managed/project",
      projectPath: "/private/managed/project/app-store-screenshots.json",
      lifecycleRevision: 1,
    });

    expect(managedSource.open).not.toHaveBeenCalled();
    expect(session).toMatchObject({
      projectId: "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      projectPath: "/private/managed/project/app-store-screenshots.json",
      descriptor: {
        sessionId: "imported-session",
        name: "Imported",
        sourceKind: "managed-project",
        lifecycleRevision: 1,
      },
    });
    expect(session.descriptor).not.toHaveProperty("displayLocation");
  });

  it("opens managed projects without exposing their server location", async () => {
    const registry = new ProjectSessionRegistry({
      createSessionId: () => "managed-session",
      managedSource: createStubManagedSource(),
    });
    const projectId = "project_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    const session = await registry.openManaged(projectId);

    expect(session).toMatchObject({
      projectId,
      descriptor: {
        sessionId: "managed-session",
        name: "Managed",
        sourceKind: "managed-project",
        lifecycleRevision: 3,
        capabilities: {
          writeInPlace: true,
          revealLocation: false,
          watchExternalChanges: false,
          nativePicker: false,
          projectLocalResources: true,
          exportProjectArchive: true,
          deleteProjectPermanently: true,
        },
      },
    });
    expect(session.descriptor).not.toHaveProperty("displayLocation");
    await expect(registry.openManaged("missing")).rejects.toThrow("Managed project does not exist");
    expect(registry.get("managed-session")).toBe(session);
  });
});
