// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { makeTempRoot } from "@screenshot-studio/core/test-support";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { ManagedProjectRepository } from "./managed-project-repository.server.js";
import { ManagedProjectSourceAdapter, ProjectSessionRegistry } from "@web/lib/session/project-session.server.js";

export const OPERATION_ID = "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const STATUS_SECRET_HASH = "2".repeat(64);

/**
 * Timeout for tests that wait on a real tsx child process: it cold-starts in about 0.6 s idle and
 * several times slower under load, so the 5 s default leaves too little headroom.
 */
export const TSX_CHILD_PROCESS_TIMEOUT_MS = 30_000;

export function projectJson(name = "Managed") {
  return JSON.stringify({
    meta: { name, schemaVersion: 1 }, fonts: [], preferredExportLayoutId: "primary",
    layouts: [{ id: "primary", name: "Primary", mode: "isolated", screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 660, height: 1434 },
      background: { type: "solid", color: "#000000" }, elements: [],
    }] }],
  });
}

/** A published managed project with an open session, ready to be deleted. */
export async function fixture() {
  const root = await makeTempRoot("managed-project-delete-");
  const config = resolveManagedProjectStorageConfig({ SCREENSHOT_STUDIO_DATA_ROOT: root });
  const repository = new ManagedProjectRepository(config);
  const stage = await repository.createStage();
  await writeFile(join(stage.path, "app-store-screenshots.json"), projectJson());
  await writeFile(join(stage.path, "resource.txt"), "keep until delete");
  const project = await repository.publishStage({ token: stage.token });
  const registry = new ProjectSessionRegistry({
    createSessionId: () => "managed-session",
    managedSource: new ManagedProjectSourceAdapter(repository),
  });
  const session = await registry.openManaged(project.id);
  const projectRevision = (await readProjectSnapshot(project.projectPath)).revision;
  return { config, repository, registry, project, session, projectRevision };
}

export function request(input: Awaited<ReturnType<typeof fixture>>) {
  return {
    id: input.project.id,
    expectedLifecycleRevision: input.project.lifecycleRevision,
    expectedProjectRevision: input.projectRevision,
    operationId: OPERATION_ID,
    statusSecretHash: STATUS_SECRET_HASH,
  };
}
