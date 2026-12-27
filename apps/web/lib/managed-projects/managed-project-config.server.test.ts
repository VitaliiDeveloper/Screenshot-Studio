// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveManagedProjectStorageConfig } from "./managed-project-config.server.js";

describe("resolveManagedProjectStorageConfig", () => {
  it("uses the invocation directory for the default managed data root", () => {
    const root = resolve("/workspace/invocation");

    expect(resolveManagedProjectStorageConfig({ INIT_CWD: root })).toMatchObject({
      root: join(root, ".screenshot-studio"),
      projectsRoot: join(root, ".screenshot-studio", "projects"),
      stagingRoot: join(root, ".screenshot-studio", "staging"),
      recoveryRoot: join(root, ".screenshot-studio", "recovery"),
      tombstonesRoot: join(root, ".screenshot-studio", "tombstones"),
      lifecycleLocksRoot: join(root, ".screenshot-studio", "lifecycle-locks"),
      catalogPath: join(root, ".screenshot-studio", "catalog.json"),
    });
    expect(resolveManagedProjectStorageConfig({ INIT_CWD: root })).not.toHaveProperty("trashRoot");
    expect(resolveManagedProjectStorageConfig({ INIT_CWD: root })).not.toHaveProperty("trashRetentionMs");
  });

  it("resolves a relative data root from the invocation directory", () => {
    expect(resolveManagedProjectStorageConfig({
      INIT_CWD: "/workspace/invocation",
      SCREENSHOT_STUDIO_DATA_ROOT: "runtime-data",
    }).root).toBe(resolve("/workspace/invocation/runtime-data"));
  });

  it("keeps an absolute data root absolute", () => {
    expect(resolveManagedProjectStorageConfig({
      INIT_CWD: "/workspace/invocation",
      SCREENSHOT_STUDIO_DATA_ROOT: "/var/lib/screenshot-studio",
    }).root).toBe(resolve("/var/lib/screenshot-studio"));
  });

  it.each([
    ["SCREENSHOT_STUDIO_MAX_PROJECT_FILES", "0"],
    ["SCREENSHOT_STUDIO_MAX_PROJECT_BYTES", "-1"],
    ["SCREENSHOT_STUDIO_STAGING_TTL_MS", "1.5"],
  ])("rejects an invalid %s before filesystem access", (name, value) => {
    expect(() => resolveManagedProjectStorageConfig({ [name]: value })).toThrow(
      new RangeError(`${name} must be a positive integer`),
    );
  });

  it("does not accept user-visible Trash retention configuration", () => {
    const config = resolveManagedProjectStorageConfig({
      SCREENSHOT_STUDIO_TRASH_RETENTION_MS: "86400000",
      SCREENSHOT_STUDIO_TRASH_RETENTION_BATCH_SIZE: "7",
    } as never);
    expect(config).not.toHaveProperty("trashRetentionMs");
    expect(config).not.toHaveProperty("trashRetentionBatchSize");
  });
});
