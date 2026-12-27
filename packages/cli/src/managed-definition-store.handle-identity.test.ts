// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { BigIntStats } from "node:fs";
import { lstat, open, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { removeTempRoots } from "@screenshot-studio/core/test-support";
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

describe("createDefinitionStore load", () => {
  describe("identity checks around the opened handle", () => {
    /** Wraps a real handle so a test can act at each step and see whether bytes were read. */
    function tracedOpen(hooks: { afterOpen?: (path: string) => Promise<void>; duringRead?: (path: string) => Promise<void> }) {
      const state = { readCalled: false, closed: 0 };
      const openDefinition: NonNullable<DefinitionStoreDependencies["openDefinition"]> = async (path, flags) => {
        const handle = await open(path, flags);
        try {
          await hooks.afterOpen?.(path);
        } catch (error) {
          await handle.close();
          throw error;
        }
        return {
          stat: (options) => handle.stat(options),
          readFile: async () => {
            state.readCalled = true;
            const bytes = await handle.readFile();
            await hooks.duringRead?.(path);
            return bytes;
          },
          close: async () => {
            state.closed += 1;
            await handle.close();
          },
        };
      };
      return { state, openDefinition };
    }

    it("rejects a definition swapped for another file after open without reading it", async () => {
      const { projectPath, widgets } = await fixture();
      const { state, openDefinition } = tracedOpen({
        afterOpen: async (path) => {
          await rename(path, join(widgets, "held.bin"));
          await writeFile(path, widgetJson("alpha", "Replacement"));
        },
      });

      const error = await caught(store.load(projectPath, "alpha", { openDefinition }));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toMatch(/^Widget definition changed while (it was opened|reading): /);
      expect(state.readCalled).toBe(false);
      expect(state.closed).toBe(1);
    });

    it("rejects a definition replaced while its bytes were read", async () => {
      const { projectPath, widgets } = await fixture();
      const { state, openDefinition } = tracedOpen({
        duringRead: async (path) => {
          await rename(path, join(widgets, "held.bin"));
          await writeFile(path, widgetJson("alpha", "Replacement"));
        },
      });

      const error = await caught(store.load(projectPath, "alpha", { openDefinition }));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definition changed while reading: ${join(widgets, "alpha.json")}`);
      expect(state.closed).toBe(1);
    });

    it("rejects a definition removed while its bytes were read", async () => {
      const { projectPath, widgets } = await fixture();
      const { state, openDefinition } = tracedOpen({
        duringRead: async (path) => {
          await rename(path, join(widgets, "held.bin"));
        },
      });

      const error = await caught(store.load(projectPath, "alpha", { openDefinition }));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definition disappeared while reading: ${join(widgets, "alpha.json")}`);
      expect(error.cause).toMatchObject({ code: "ENOENT" });
      expect(state.closed).toBe(1);
    });

    /**
     * Windows cannot rename a directory that holds an open file, so the post-open directory change is
     * simulated through the inspection seam on every platform.
     */
    function directoryChangedAfterOpen(widgets: string, change: (stats: BigIntStats) => BigIntStats) {
      const { state, openDefinition } = tracedOpen({});
      let opened = false;
      const dependencies: DefinitionStoreDependencies = {
        openDefinition: async (path, flags) => {
          const handle = await openDefinition(path, flags);
          opened = true;
          return handle;
        },
        lstatDefinitionPath: async (path, options) => {
          const stats = await lstat(path, options);
          return opened && path === widgets ? change(stats) : stats;
        },
      };
      return { state, dependencies };
    }

    it("rejects a definitions directory that disappears after open", async () => {
      const { projectPath, widgets } = await fixture();
      const { state, dependencies } = directoryChangedAfterOpen(widgets, () => {
        throw errno("ENOENT");
      });

      const error = await caught(store.load(projectPath, "alpha", dependencies));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definitions directory disappeared: ${widgets}`);
      expect(error.cause).toMatchObject({ code: "ENOENT" });
      expect(state.readCalled).toBe(false);
      expect(state.closed).toBe(1);
    });

    it("rejects a definitions directory replaced by another directory after open", async () => {
      const { projectPath, widgets } = await fixture();
      const { state, dependencies } = directoryChangedAfterOpen(widgets, (stats) =>
        Object.assign(Object.create(Object.getPrototypeOf(stats) as object) as BigIntStats, stats, {
          ino: stats.ino + 1n,
        }));

      const error = await caught(store.load(projectPath, "alpha", dependencies));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definitions directory changed while reading: ${widgets}`);
      expect(state.readCalled).toBe(false);
      expect(state.closed).toBe(1);
    });

    it("rejects a handle that does not describe a regular file", async () => {
      const { projectPath, widgets } = await fixture();
      let closed = false;
      const error = await caught(store.load(projectPath, "alpha", {
        openDefinition: async () => {
          const directoryStats = await lstat(widgets, { bigint: true });
          return {
            stat: async () => directoryStats,
            readFile: async () => Buffer.from(widgetJson("alpha")),
            close: async () => {
              closed = true;
            },
          };
        },
      }));
      expect(error).toBeInstanceOf(WidgetValidationError);
      expect(error.message).toBe(`Widget definition must be a regular file: ${join(widgets, "alpha.json")}`);
      expect(closed).toBe(true);
    });

    it("fails with the close error when only closing the handle fails", async () => {
      const { projectPath } = await fixture();
      const closeError = new Error("widget close failed");
      await expect(store.load(projectPath, "alpha", {
        openDefinition: async (path, flags) => {
          const handle = await open(path, flags);
          return {
            stat: (options) => handle.stat(options),
            readFile: () => handle.readFile(),
            close: async () => {
              await handle.close();
              throw closeError;
            },
          };
        },
      })).rejects.toBe(closeError);
    });

    it("keeps both the read failure and the close failure", async () => {
      const { projectPath } = await fixture();
      const readError = new Error("widget read failed");
      const closeError = new Error("widget close failed");
      const error = await caught(store.load(projectPath, "alpha", {
        openDefinition: async (path, flags) => {
          const handle = await open(path, flags);
          return {
            stat: (options) => handle.stat(options),
            readFile: async () => {
              throw readError;
            },
            close: async () => {
              await handle.close();
              throw closeError;
            },
          };
        },
      }));
      expect(error).toBeInstanceOf(AggregateError);
      expect((error as AggregateError).errors).toEqual([readError, closeError]);
      expect(error.message).toBe("widget read failed; widget definition close failed: widget close failed");
      expect(error.cause).toBe(readError);
    });
  });
});
