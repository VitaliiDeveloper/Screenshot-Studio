// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { DURABLE_SCENARIO_TIMEOUT_MS, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import { ManagedProjectLifecycleService } from "./managed-project-lifecycle.server.js";
import {
  fixture,
  OPERATION_ID,
  projectJson,
  request,
  STATUS_SECRET_HASH,
} from "./managed-project-lifecycle-test-fixtures.js";
import { ManagedProjectNotFoundError, ManagedProjectRepository } from "./managed-project-repository.server.js";

afterEach(removeTempRoots);

describe("ManagedProjectLifecycleService deletion recovery", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  it("retains recovery evidence on move errors and reconciles it after restart", async () => {
    const input = await fixture();
    const failing = new ManagedProjectLifecycleService(input.config, input.registry, {
      rename: async (from, to) => {
        if (from.includes(`${sep}projects${sep}${input.project.id}`)
          && to.includes(`${sep}tombstones${sep}${input.project.id}.`)) {
          throw Object.assign(new Error("cross-device move rejected"), { code: "EXDEV" });
        }
        await rename(from, to);
      },
    });

    await expect(failing.permanentlyDelete(request(input))).rejects.toThrow(/cross-device/i);
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "reserved" });
    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .resolves.toBeUndefined();
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "complete" });
    await expect(lstat(input.project.projectDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual([]);
    await expect(readdir(input.config.recoveryRoot)).resolves.toEqual([]);
  });

  it("resumes only an exact operation, secret hash, and revision tuple", async () => {
    const input = await fixture();
    const pausing = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-reservation") throw new Error("pause after reservation");
      },
    });
    await expect(pausing.permanentlyDelete(request(input))).rejects.toThrow(/pause after reservation/i);
    const resumed = new ManagedProjectLifecycleService(input.config, input.registry);

    await expect(resumed.permanentlyDelete({
      ...request(input), statusSecretHash: "3".repeat(64),
    })).rejects.toThrow(/conflicting deletion operation/i);
    await expect(resumed.permanentlyDelete({
      ...request(input), expectedProjectRevision: "4".repeat(64),
    })).rejects.toThrow(/conflicting deletion operation/i);
    await expect(resumed.permanentlyDelete({
      ...request(input), operationId: "operation_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    })).rejects.toThrow(/conflicting deletion operation/i);
    await expect(resumed.permanentlyDelete(request(input))).resolves.toMatchObject({ state: "complete" });
    await expect(resumed.permanentlyDelete({
      ...request(input), expectedProjectRevision: "4".repeat(64),
    })).rejects.toThrow(/conflicting deletion operation/i);
  });

  it("authorizes operation status by exact operation and secret hash after session invalidation", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-reservation") throw new Error("lost delete response");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/lost delete response/i);

    const restarted = new ManagedProjectLifecycleService(input.config, input.registry);
    await expect(restarted.reconcileDeletionOperation({
      operationId: OPERATION_ID,
      statusSecretHash: "3".repeat(64),
    })).resolves.toBeUndefined();
    await expect(restarted.reconcileDeletionOperation({
      operationId: "operation_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      statusSecretHash: STATUS_SECRET_HASH,
    })).resolves.toBeUndefined();
    await expect(restarted.reconcileDeletionOperation({
      operationId: OPERATION_ID,
      statusSecretHash: STATUS_SECRET_HASH,
    })).resolves.toMatchObject({ state: "complete", projectRevision: input.projectRevision });
    expect(input.registry.peek(input.session.descriptor.sessionId)).toBeUndefined();
  });

  it("fails closed when the reserved source identity is replaced before recovery", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-reservation") throw new Error("pause after reservation");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause after reservation/i);
    const original = join(input.config.root, "original-project");
    await rename(input.project.projectDirectory, original);
    await mkdir(input.project.projectDirectory);
    await writeFile(input.project.projectPath, projectJson("Replacement"));

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/identity changed/i);
    await expect(readFile(join(original, "resource.txt"), "utf8")).resolves.toBe("keep until delete");
    await expect(readFile(input.project.projectPath, "utf8")).resolves.toContain("Replacement");
  });

  it("fails closed when the tombstone identity is replaced before recovery", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-commit") throw new Error("pause after catalog commit");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause after catalog commit/i);
    const [tombstoneName] = await readdir(input.config.tombstonesRoot);
    const tombstone = join(input.config.tombstonesRoot, tombstoneName!);
    const original = join(input.config.root, "original-tombstone");
    await rename(tombstone, original);
    await mkdir(tombstone);
    await writeFile(join(tombstone, "app-store-screenshots.json"), projectJson("Replacement"));

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/tombstone no longer matches recovery intent/i);
    await expect(readFile(join(original, "resource.txt"), "utf8")).resolves.toBe("keep until delete");
    await expect(readFile(join(tombstone, "app-store-screenshots.json"), "utf8"))
      .resolves.toContain("Replacement");
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "cleanup-pending" });
    await expect(readdir(input.config.recoveryRoot)).resolves.toHaveLength(1);
  });

  it("finishes a tombstone removal that was interrupted after unlinking the Project document", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-journal") throw new Error("pause after catalog journal");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause after catalog journal/i);
    const tombstone = join(input.config.tombstonesRoot, `${input.project.id}.${OPERATION_ID}`);
    await rm(join(tombstone, "app-store-screenshots.json"));

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .resolves.toBeUndefined();
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "complete" });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual([]);
    await expect(readdir(input.config.recoveryRoot)).resolves.toEqual([]);
  });

  it("keeps reconciling other deletions after one record fails", async () => {
    const input = await fixture();
    const stage = await input.repository.createStage();
    await writeFile(join(stage.path, "app-store-screenshots.json"), projectJson("Second"));
    const second = await input.repository.publishStage({ token: stage.token });
    const secondOperationId = "operation_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const pausing = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-commit") throw new Error("pause after catalog commit");
      },
    });
    await expect(pausing.permanentlyDelete(request(input))).rejects.toThrow(/pause/i);
    await expect(pausing.permanentlyDelete({
      ...request(input),
      id: second.id,
      expectedProjectRevision: (await readProjectSnapshot(second.projectPath)).revision,
      operationId: secondOperationId,
    })).rejects.toThrow(/pause/i);
    const stuckTombstone = join(input.config.tombstonesRoot, `${input.project.id}.${OPERATION_ID}`);
    await rename(stuckTombstone, join(input.config.root, "original-tombstone"));
    await mkdir(stuckTombstone);

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/tombstone no longer matches recovery intent/i);
    const catalog = new ManagedProjectCatalogStore(input.config);
    await expect(catalog.getDeletionEvidence(OPERATION_ID)).resolves.toMatchObject({ state: "cleanup-pending" });
    await expect(catalog.getDeletionEvidence(secondOperationId)).resolves.toMatchObject({ state: "complete" });
  });

  it("rejects a forged pending intent and preserves its tombstone", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-commit") throw new Error("pause after catalog commit");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause after catalog commit/i);
    const intentPath = join(input.config.recoveryRoot, `${input.project.id}.json`);
    const intent = JSON.parse(await readFile(intentPath, "utf8")) as Record<string, unknown>;
    intent.unknown = true;
    await writeFile(intentPath, `${JSON.stringify(intent, null, 2)}\n`);

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/intent properties/i);
    await expect(readdir(input.config.tombstonesRoot)).resolves.toHaveLength(1);
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "cleanup-pending" });
  });

  it("reports an orphan delete intent without catalog evidence", async () => {
    const input = await fixture();
    await writeFile(join(input.config.recoveryRoot, `${input.project.id}.json`), `${JSON.stringify({
      version: 1,
      operation: "delete",
      operationId: OPERATION_ID,
      id: input.project.id,
    })}\n`);

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/orphan|evidence/i);
    await expect(readFile(input.project.projectPath, "utf8")).resolves.toContain("Managed");
  });

  it("keeps ordinary repository reads fenced while a deletion intent is pending", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-intent") throw new Error("pause with intent");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause with intent/i);

    await expect(new ManagedProjectRepository(input.config).open(input.project.id))
      .rejects.toBeInstanceOf(ManagedProjectNotFoundError);
  });

  it("runs deletion recovery during ordinary repository initialization", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-commit") throw new Error("simulated process exit");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/process exit/i);

    await expect(new ManagedProjectRepository(input.config).initialize()).resolves.toBeUndefined();
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "complete", projectRevision: input.projectRevision });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual([]);
    await expect(readdir(input.config.recoveryRoot)).resolves.toEqual([]);
  });

  it("still recovers publications when a deletion record is stuck", async () => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === "after-catalog-commit") throw new Error("pause after catalog commit");
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause after catalog commit/i);
    const tombstone = join(input.config.tombstonesRoot, `${input.project.id}.${OPERATION_ID}`);
    await rename(tombstone, join(input.config.root, "original-tombstone"));
    await mkdir(tombstone);
    const stage = await input.repository.createStage();
    const publishIntentPath = join(input.config.recoveryRoot, "project_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.json");
    await writeFile(publishIntentPath, `${JSON.stringify({
      version: 1,
      operation: "publish",
      id: "project_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      token: stage.token,
      name: "Rolled back",
      createdAt: "2026-07-19T00:00:00.000Z",
      phase: "directory-published",
    })}\n`);

    await expect(new ManagedProjectRepository(input.config).initialize())
      .rejects.toThrow(/tombstone no longer matches recovery intent/i);
    await expect(lstat(publishIntentPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(stage.path)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
