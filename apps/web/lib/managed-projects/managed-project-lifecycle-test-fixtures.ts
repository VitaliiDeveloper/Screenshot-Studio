// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";
import { ManagedProjectRepository } from "./managed-project-repository.server.js";
import { ManagedProjectSourceAdapter, ProjectSessionRegistry } from "@web/lib/session/project-session.server.js";

// Each scenario stages, publishes, and journals managed projects through locked, fsync'd writes:
// about 0.1 s idle, but several seconds on Windows while the full suite saturates disk and CPU.
export const DURABLE_SCENARIO_TIMEOUT_MS = 20_000;
export const OPERATION_ID = "operation_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
export const STATUS_SECRET_HASH = "2".repeat(64);

const roots: string[] = [];

/** Creates a temporary root that {@link removeTempRoots} deletes after the test. */
export async function makeTempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

// Windows can briefly hold fresh temp files open (indexing, antivirus): retry instead of failing.
export async function removeTempRoots(): Promise<void> {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true, maxRetries: 5 })));
}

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
