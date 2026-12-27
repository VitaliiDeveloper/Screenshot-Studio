// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, mkdir, open, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import type { DefinitionStoreDependencies } from "./managed-definition-store.js";
import {
  WidgetValidationError,
  caught,
  errno,
  fixture,
  store,
  widgetJson,
} from "./managed-definition-store-test-support.js";

afterEach(removeTempRoots);

describe("createDefinitionStore list", () => {
  it("returns an empty list when the definitions directory is missing", async () => {
    const { projectPath, widgets } = await fixture();
    await rm(widgets, { recursive: true });
    await expect(store.list(projectPath)).resolves.toEqual([]);
    await expect(store.listWithErrors(projectPath)).resolves.toEqual({ definitions: [], errors: [] });
  });

  it("fails when the project path itself cannot be resolved", async () => {
    const root = await makeTempRoot("definition-store-no-project-");
    await expect(store.list(join(root, "app-store-screenshots.json")))
      .rejects.toThrow(/Unable to resolve existing project path/);
  });

  it("lists definitions sorted by id, ignoring non-JSON entries and directories", async () => {
    const { projectPath, widgets } = await fixture();
    await writeFile(join(widgets, "aardvark.json"), widgetJson("aardvark"));
    await writeFile(join(widgets, "notes.txt"), "not a definition");
    await writeFile(join(widgets, "alpha.json.bak"), "{ broken");
    await mkdir(join(widgets, "nested.json"));

    await expect(store.list(projectPath)).resolves.toEqual([
      { id: "aardvark", label: "Widget aardvark" },
      { id: "alpha", label: "Widget alpha" },
      { id: "beta", label: "Widget beta" },
    ]);
  });

  it("collects malformed and misnamed files as sorted error entries beside the valid ones", async () => {
    const { projectPath, widgets } = await fixture();
    await writeFile(join(widgets, "zulu.json"), "{ not json");
    await writeFile(join(widgets, "mislabeled.json"), widgetJson("other"));
    await writeFile(join(widgets, "bad-id.json"), JSON.stringify({ id: "Bad_Id", label: "x" }));

    const listing = await store.listWithErrors(projectPath);
    expect(listing.definitions.map(({ id }) => id)).toEqual(["alpha", "beta"]);
    expect(listing.errors.map(({ file }) => file)).toEqual([
      "widgets/bad-id.json",
      "widgets/mislabeled.json",
      "widgets/zulu.json",
    ]);
    for (const { error } of listing.errors) expect(error).toBeInstanceOf(WidgetValidationError);
    expect(listing.errors[1]!.error.message).toBe(`Widget file mislabeled.json must match its id "other"`);
    expect(listing.errors[0]!.error.message).toMatch(/^Invalid widget at .*bad-id\.json: widget id must be/);

    const error = await caught(store.list(projectPath));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(listing.errors[0]!.error.message);
  });

  it("rejects the whole listing when a JSON entry is a symbolic link, but ignores other linked entries", async () => {
    const { root, projectPath, widgets } = await fixture();
    const target = join(root, "target.txt");
    await writeFile(target, widgetJson("gamma"));
    await symlink(target, join(widgets, "notes.txt"));
    await expect(store.list(projectPath)).resolves.toHaveLength(2);

    await symlink(target, join(widgets, "gamma.json"));
    const error = await caught(store.listWithErrors(projectPath));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(`Widget definition must not be a symbolic link: ${join(widgets, "gamma.json")}`);
  });

  it("fails closed when a listed definition disappears before it is read", async () => {
    const { projectPath, widgets } = await fixture();
    const error = await caught(store.listWithErrors(projectPath, {
      lstatDefinitionPath: async (path, options) => {
        if (basename(path) === "beta.json") await rm(path, { force: true });
        return lstat(path, options);
      },
    }));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(`Widget definition disappeared while listing: ${join(widgets, "beta.json")}`);
    expect(error.cause).toMatchObject({ code: "ENOENT" });
  });

  it("fails closed when the definitions directory is swapped between readdir and the reads", async () => {
    const { root, projectPath, widgets } = await fixture();
    let directoryInspections = 0;
    const error = await caught(store.listWithErrors(projectPath, {
      lstatDefinitionPath: async (path, options) => {
        if (path === widgets && ++directoryInspections === 2) {
          await rename(widgets, join(root, "held-widgets"));
          await mkdir(widgets);
          await writeFile(join(widgets, "alpha.json"), widgetJson("alpha", "Replacement"));
        }
        return lstat(path, options);
      },
    }));
    expect(error).toBeInstanceOf(WidgetValidationError);
    expect(error.message).toBe(`Widget definitions directory changed while reading: ${widgets}`);
  });

  it("resolves the definitions directory beside a symlinked project file's target", async () => {
    const { projectPath } = await fixture();
    const elsewhere = await makeTempRoot("definition-store-link-");
    const linkedProject = join(elsewhere, "app-store-screenshots.json");
    await symlink(projectPath, linkedProject);

    await expect(store.list(linkedProject)).resolves.toEqual([
      { id: "alpha", label: "Widget alpha" },
      { id: "beta", label: "Widget beta" },
    ]);
  });

  describe("concurrent reads", () => {
    async function manyDefinitions(count: number) {
      const context = await fixture();
      await rm(join(context.widgets, "alpha.json"));
      await rm(join(context.widgets, "beta.json"));
      const ids = Array.from({ length: count }, (_, index) => `w-${String(index).padStart(2, "0")}`);
      await Promise.all([...ids].reverse().map((id) => writeFile(join(context.widgets, `${id}.json`), widgetJson(id))));
      return { ...context, ids };
    }

    function countingOpen(failFor?: string) {
      const counts = { opened: 0, closed: 0, inFlight: 0, maxInFlight: 0 };
      const openDefinition: NonNullable<DefinitionStoreDependencies["openDefinition"]> = async (path, flags) => {
        if (failFor && basename(path) === failFor) throw errno("EIO");
        const handle = await open(path, flags);
        counts.opened += 1;
        counts.inFlight += 1;
        counts.maxInFlight = Math.max(counts.maxInFlight, counts.inFlight);
        return {
          stat: (options) => handle.stat(options),
          readFile: () => handle.readFile(),
          close: async () => {
            counts.inFlight -= 1;
            counts.closed += 1;
            await handle.close();
          },
        };
      };
      return { counts, openDefinition };
    }

    it("reads every definition concurrently, closes each handle, and returns them sorted", async () => {
      const { projectPath, ids } = await manyDefinitions(24);
      const { counts, openDefinition } = countingOpen();

      const definitions = await store.list(projectPath, { openDefinition });

      expect(definitions.map(({ id }) => id)).toEqual(ids);
      expect(counts.opened).toBe(24);
      expect(counts.closed).toBe(24);
      expect(counts.maxInFlight).toBeGreaterThan(1);
    });

    it("rejects the listing on one read failure without leaking the other handles", async () => {
      const { projectPath } = await manyDefinitions(24);
      const { counts, openDefinition } = countingOpen("w-07.json");

      const error = await caught(store.list(projectPath, { openDefinition }));
      expect(error).toMatchObject({ code: "EIO" });

      await vi.waitFor(() => {
        expect(counts.opened).toBe(23);
        expect(counts.closed).toBe(counts.opened);
      });
    });
  });
});
