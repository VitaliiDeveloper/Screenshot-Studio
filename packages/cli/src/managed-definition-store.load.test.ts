// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { constants } from "node:fs";
import { mkdir, open, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { DEFINITION_ID, type DefinitionStoreDependencies } from "./managed-definition-store.js";
import {
  WidgetNotFoundError,
  WidgetValidationError,
  caught,
  errno,
  fixture,
  store,
  widgetJson,
} from "./managed-definition-store-test-support.js";

afterEach(removeTempRoots);

describe("DEFINITION_ID", () => {
  it.each(["a", "accent-card", "v2-hero-3"])("accepts %s", (id) => {
    expect(DEFINITION_ID.test(id)).toBe(true);
  });

  it.each(["", "Accent", "accent_card", "-lead", "trail-", "double--dash", "../escape", "a.json"])(
    "rejects %j",
    (id) => {
      expect(DEFINITION_ID.test(id)).toBe(false);
    },
  );
});

describe("createDefinitionStore load", () => {
  it("loads a definition with no-follow, non-blocking read-only flags", async () => {
    const { projectPath, widgets } = await fixture();
    const opened: Array<{ path: string; flags: number }> = [];

    await expect(store.load(projectPath, "alpha", {
      openDefinition: async (path, flags) => {
        opened.push({ path, flags });
        return open(path, flags);
      },
    })).resolves.toEqual({ id: "alpha", label: "Widget alpha" });

    expect(opened).toHaveLength(1);
    expect(opened[0]!.path).toBe(join(widgets, "alpha.json"));
    const { flags } = opened[0]!;
    expect(flags & (constants.O_WRONLY | constants.O_RDWR)).toBe(0);
    if (typeof constants.O_NOFOLLOW === "number") expect(flags & constants.O_NOFOLLOW).not.toBe(0);
    if (typeof constants.O_NONBLOCK === "number") expect(flags & constants.O_NONBLOCK).not.toBe(0);
  });

  it("reports a missing file or directory as not found with the errno cause", async () => {
    const { projectPath, widgets } = await fixture();

    const missingFile = await caught(store.load(projectPath, "gamma"));
    expect(missingFile).toBeInstanceOf(WidgetNotFoundError);
    expect(missingFile.message).toBe(`Widget "gamma" not found at ${join(widgets, "gamma.json")}`);
    expect(missingFile.cause).toMatchObject({ code: "ENOENT" });

    await rm(widgets, { recursive: true });
    const missingDirectory = await caught(store.load(projectPath, "alpha"));
    expect(missingDirectory).toBeInstanceOf(WidgetNotFoundError);
    expect(missingDirectory.cause).toMatchObject({ code: "ENOENT" });
  });

  it("wraps a parse failure as a validation error naming the file", async () => {
    const { projectPath, widgets } = await fixture();
    await writeFile(join(widgets, "alpha.json"), "{ not json");

    const error = await caught(store.load(projectPath, "alpha"));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toMatch(/^Invalid widget at .*alpha\.json: /);
    expect(error.cause).toBeInstanceOf(SyntaxError);
  });

  it("rejects a file whose id differs from the requested id", async () => {
    const { projectPath, widgets } = await fixture();
    await writeFile(join(widgets, "alpha.json"), widgetJson("beta"));

    const error = await caught(store.load(projectPath, "alpha"));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(`Widget file id "beta" does not match requested id "alpha"`);
  });

  it("rejects a definitions path that is not a directory", async () => {
    const { projectPath, widgets } = await fixture();
    await rm(widgets, { recursive: true });
    await writeFile(widgets, "not a directory");

    await expect(store.load(projectPath, "alpha"))
      .rejects.toThrow(new WidgetValidationError(`Widget definitions path must be a directory: ${widgets}`));
    await expect(store.list(projectPath))
      .rejects.toThrow(/Widget definitions path must be a directory/);
  });

  it("rejects a definition that is not a regular file", async () => {
    const { projectPath, widgets } = await fixture();
    await mkdir(join(widgets, "gamma.json"));

    const error = await caught(store.load(projectPath, "gamma"));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(`Widget definition must be a regular file: ${join(widgets, "gamma.json")}`);
  });

  it("rejects a directory or definition whose canonical path leaves the project root", async () => {
    const { projectPath } = await fixture();
    const outside = await makeTempRoot("definition-store-outside-");
    const escapeFor = (suffix: string): DefinitionStoreDependencies => ({
      realpathDefinitionPath: async (path) => (path.endsWith(suffix) ? join(outside, basename(path)) : realpath(path)),
    });

    const directoryError = await caught(store.load(projectPath, "alpha", escapeFor("widgets")));
    expect(directoryError).toBeInstanceOf(WidgetValidationError);
    expect(directoryError.message).toBe(
      `Widget definitions directory must stay inside canonical project root ${dirname(projectPath)}`,
    );

    const leafError = await caught(store.load(projectPath, "alpha", escapeFor("alpha.json")));
    expect(leafError).toBeInstanceOf(WidgetValidationError);
    expect(leafError.message).toBe(`Widget definition must stay inside canonical project root ${dirname(projectPath)}`);
  });

  it("propagates an unexpected inspection failure unchanged", async () => {
    const { projectPath } = await fixture();
    const denied = errno("EACCES");

    await expect(store.load(projectPath, "alpha", {
      lstatDefinitionPath: async () => {
        throw denied;
      },
    })).rejects.toBe(denied);
    await expect(store.load(projectPath, "alpha", {
      realpathDefinitionPath: async () => {
        throw denied;
      },
    })).rejects.toBe(denied);
  });

  describe("open failures", () => {
    it("reports ELOOP as a symbolic-link validation error", async () => {
      const { projectPath, widgets } = await fixture();
      const loop = errno("ELOOP");

      const error = await caught(store.load(projectPath, "alpha", {
        openDefinition: async () => {
          throw loop;
        },
      }));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definition must not be a symbolic link: ${join(widgets, "alpha.json")}`);
      expect(error.cause).toBe(loop);
    });

    it("reports a definition removed just before open as not found", async () => {
      const { projectPath } = await fixture();
      const error = await caught(store.load(projectPath, "alpha", {
        openDefinition: async (path, flags) => {
          await rm(path);
          return open(path, flags);
        },
      }));
      expect(error).toBeInstanceOf(WidgetNotFoundError);
      expect(error.cause).toMatchObject({ code: "ENOENT" });
    });

    it("propagates any other open failure unchanged", async () => {
      const { projectPath } = await fixture();
      const busy = errno("EBUSY");
      await expect(store.load(projectPath, "alpha", {
        openDefinition: async () => {
          throw busy;
        },
      })).rejects.toBe(busy);
    });
  });

  it("rejects a definitions directory that is a symbolic link", async () => {
    const { root, projectPath, widgets } = await fixture();
    const inside = join(root, "real-widgets");
    await rename(widgets, inside);
    await symlink(inside, widgets, "dir");

    await expect(store.load(projectPath, "alpha"))
      .rejects.toThrow(new WidgetValidationError(`Widget definitions directory must not be a symbolic link: ${widgets}`));
  });

  it("rejects a definition that is a symbolic link, even to a file inside the project", async () => {
    const { root, projectPath, widgets } = await fixture();
    const inside = join(root, "alpha-target.json");
    await rename(join(widgets, "alpha.json"), inside);
    await symlink(inside, join(widgets, "alpha.json"));

    await expect(store.load(projectPath, "alpha"))
      .rejects.toThrow(/^Widget definition must not be a symbolic link: /);
  });
});
