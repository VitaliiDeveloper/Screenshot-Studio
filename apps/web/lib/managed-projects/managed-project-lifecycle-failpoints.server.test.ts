// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DURABLE_SCENARIO_TIMEOUT_MS, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ManagedProjectCatalogStore } from "./managed-project-catalog.server.js";
import { ManagedProjectLifecycleService } from "./managed-project-lifecycle.server.js";
import {
  fixture,
  OPERATION_ID,
  request,
} from "./managed-project-lifecycle-test-fixtures.js";

afterEach(removeTempRoots);

describe("ManagedProjectLifecycleService deletion failpoints", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  // One fixture per case, so each durable scenario gets its own timeout budget.
  it.each([
    { failpoint: "after-intent" as const, phase: "catalog-removed", evidence: "reserved" },
    { failpoint: "after-catalog-commit" as const, phase: "prepared", evidence: "cleanup-pending" },
    { failpoint: "after-catalog-journal" as const, phase: "tombstone-removed", evidence: "cleanup-pending" },
    { failpoint: "after-catalog-journal" as const, phase: null, evidence: "cleanup-pending" },
  ])("rejects a $phase intent after the $failpoint boundary without deleting evidence", async (testCase) => {
    const input = await fixture();
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: (point) => {
        if (point === testCase.failpoint) throw new Error(`pause at ${point}`);
      },
    });
    await expect(lifecycle.permanentlyDelete(request(input))).rejects.toThrow(/pause at/i);
    const intentPath = join(input.config.recoveryRoot, `${input.project.id}.json`);
    if (testCase.phase === null) {
      await rm(intentPath);
    } else {
      const intent = JSON.parse(await readFile(intentPath, "utf8")) as Record<string, unknown>;
      intent.phase = testCase.phase;
      await writeFile(intentPath, `${JSON.stringify(intent, null, 2)}\n`);
    }
    const directoriesBefore = await readdir(input.config.tombstonesRoot);

    await expect(new ManagedProjectLifecycleService(input.config, input.registry).reconcileAll())
      .rejects.toThrow(/phase|directory state|inconsistent/i);
    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: testCase.evidence });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual(directoriesBefore);
  });

  it.each([
    "after-reservation",
    "after-intent",
    "after-directory-move",
    "after-quarantined-journal",
    "after-catalog-commit",
    "after-catalog-journal",
    "after-session-invalidation",
    "after-tombstone-removal",
    "after-tombstone-journal",
    "after-intent-removal",
  ] as const)("recovers forward after the %s boundary fails", async (failurePoint) => {
    const input = await fixture();
    let injected = false;
    const lifecycle = new ManagedProjectLifecycleService(input.config, input.registry, {
      failpoint: async (point) => {
        if (!injected && point === failurePoint) {
          injected = true;
          throw new Error(`injected ${point} failure`);
        }
      },
    });

    await expect(lifecycle.permanentlyDelete(request(input)))
      .rejects.toThrow(`injected ${failurePoint} failure`);
    const restarted = new ManagedProjectLifecycleService(input.config, input.registry);
    await restarted.reconcileAll();

    await expect(new ManagedProjectCatalogStore(input.config).getDeletionEvidence(OPERATION_ID))
      .resolves.toMatchObject({ state: "complete", projectId: input.project.id });
    await expect(lstat(input.project.projectDirectory)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readdir(input.config.tombstonesRoot)).resolves.toEqual([]);
    await expect(readdir(input.config.recoveryRoot)).resolves.toEqual([]);
  });
});
