// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "@screenshot-studio/core/model";
import { projectRevision } from "@screenshot-studio/core/storage";
import { makeTempRoot, pastVersionProject, removeTempRoots } from "@screenshot-studio/core/test-support";
import type { ManagedProjectStorageConfig } from "@web/lib/managed-projects/managed-project-config.server.js";
import { readManagedProjectTree } from "@web/lib/managed-projects/managed-project-tree.server.js";
import { ProjectLibraryService } from "./project-library.server.js";
import { ProjectSessionRegistry } from "./project-session.server.js";

// The production registry has no step yet; the open paths read with the artificial one.
vi.mock("@screenshot-studio/core/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@screenshot-studio/core/storage")>();
  const { TEST_PROJECT_MIGRATIONS } = await import("@screenshot-studio/core/test-support");
  return {
    ...actual,
    readMigratableProjectSnapshot: (path: string, options: Parameters<typeof actual.readMigratableProjectSnapshot>[1] = {}) =>
      actual.readMigratableProjectSnapshot(path, { ...options, migrations: TEST_PROJECT_MIGRATIONS }),
  };
});

afterEach(removeTempRoots);

const localRecentId = "recent_00000000000000000000000000000002";

async function olderProject(): Promise<{ directory: string; path: string; bytes: string }> {
  const directory = await makeTempRoot("project-open-migration-");
  const path = join(directory, "app-store-screenshots.json");
  const bytes = `${JSON.stringify(pastVersionProject({
    meta: { name: "Shop", schemaVersion: SCHEMA_VERSION },
    preferredExportLayoutId: "main",
    layouts: [{
      id: "main", name: "Main", mode: "isolated",
      screens: [{
        id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
        artboard: { width: 660, height: 1434 },
        background: { type: "solid", color: "#000000" },
        elements: [],
      }],
    }],
  }), null, 2)}\n`;
  writeFileSync(path, bytes);
  return { directory, path, bytes };
}

describe("opening a project saved with an older schema version", () => {
  it("keeps its Projects card available", async () => {
    const { path, bytes } = await olderProject();
    const service = new ProjectLibraryService({
      catalog: { listActive: vi.fn(async () => []) },
      repository: { open: vi.fn() },
      recent: {
        list: vi.fn(async () => ({ entries: [{
          recentId: localRecentId,
          sourceKind: "local-file" as const,
          name: "Shop",
          lastOpenedAt: "2026-12-05T10:00:00.000Z",
          availability: "available" as const,
        }] })),
        inspect: vi.fn(async () => ({ projectPath: path }) as never),
        activate: vi.fn(),
      },
    });

    const { entries } = await service.list();

    expect(entries[0]).toMatchObject({ entryId: localRecentId, name: "Shop", availability: "available", layoutCount: 1 });
    expect(readFileSync(path, "utf8")).toBe(bytes);
  });

  it("opens a local session, so Workspace can ask before the file is rewritten", async () => {
    const { path, bytes } = await olderProject();

    const session = await new ProjectSessionRegistry().openLocal(path);

    expect(session.descriptor.name).toBe("Shop");
    expect(readFileSync(path, "utf8")).toBe(bytes);
  });

  it("still reads as a managed project tree, with the revision of the bytes on disk", async () => {
    const { directory, bytes } = await olderProject();

    const snapshot = await readManagedProjectTree(directory, {
      maxProjectFiles: 10,
      maxProjectBytes: 1_000_000,
    } as ManagedProjectStorageConfig);

    expect(snapshot.project.meta.name).toBe("Shop");
    expect(snapshot.migration?.fromVersion).toBe(SCHEMA_VERSION - 1);
    expect(snapshot.revision).toBe(projectRevision(bytes));
  });
});
