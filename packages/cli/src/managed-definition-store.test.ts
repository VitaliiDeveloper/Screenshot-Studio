// SPDX-License-Identifier: Apache-2.0
import { constants, type BigIntStats } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFINITION_ID,
  createDefinitionStore,
  type DefinitionStoreDependencies,
} from "./managed-definition-store.js";

class WidgetValidationError extends Error {
  override name = "WidgetValidationError";
}
class WidgetNotFoundError extends Error {
  override name = "WidgetNotFoundError";
}

interface Widget {
  id: string;
  label: string;
}

function parseWidget(json: string): Widget {
  const value = JSON.parse(json) as Partial<Widget>;
  if (typeof value.id !== "string" || !DEFINITION_ID.test(value.id)) {
    throw new Error("widget id must be a kebab-case slug");
  }
  if (typeof value.label !== "string") throw new Error("widget label must be a string");
  return { id: value.id, label: value.label };
}

const store = createDefinitionStore<Widget>({
  directoryName: "widgets",
  noun: "Widget",
  parse: parseWidget,
  ValidationError: WidgetValidationError,
  NotFoundError: WidgetNotFoundError,
});

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  roots.push(directory);
  return directory;
}

function widgetJson(id: string, label = `Widget ${id}`): string {
  return JSON.stringify({ id, label });
}

/** A project with a canonical path and a `widgets/` directory holding `alpha` and `beta`. */
async function fixture() {
  const root = await temporaryDirectory("definition-store-");
  const projectPath = join(root, "app-store-screenshots.json");
  await writeFile(projectPath, "{}");
  const widgets = join(root, "widgets");
  await mkdir(widgets);
  await writeFile(join(widgets, "alpha.json"), widgetJson("alpha"));
  await writeFile(join(widgets, "beta.json"), widgetJson("beta"));
  return { root, projectPath, widgets };
}

async function caught(promise: Promise<unknown>): Promise<Error> {
  const error = await promise.then(() => undefined, (failure: unknown) => failure);
  expect(error).toBeInstanceOf(Error);
  return error as Error;
}

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: simulated`), { code });
}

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
    const outside = await temporaryDirectory("definition-store-outside-");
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

describe("createDefinitionStore list", () => {
  it("returns an empty list when the definitions directory is missing", async () => {
    const { projectPath, widgets } = await fixture();
    await rm(widgets, { recursive: true });
    await expect(store.list(projectPath)).resolves.toEqual([]);
    await expect(store.listWithErrors(projectPath)).resolves.toEqual({ definitions: [], errors: [] });
  });

  it("fails when the project path itself cannot be resolved", async () => {
    const root = await temporaryDirectory("definition-store-no-project-");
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
    const elsewhere = await temporaryDirectory("definition-store-link-");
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
