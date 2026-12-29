// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { ProjectFontRegistrationError } from "@screenshot-studio/core/fonts";
import type { FontAsset, Project } from "@screenshot-studio/core/model";
import { DEFAULT_STORE_SPECS } from "@screenshot-studio/core/export";
import {
  applyEditorResourceResult,
  cacheDecodedProjectImage,
  loadEditorResources,
  loadProjectFontWarnings,
  missingImageUrls,
  runEditorResourceReload,
  selectEditorResourceSerializer,
  type EditorResourceSerializer,
} from "./editor-resources";
import { editorStore } from "@web/lib/editor/editor-store";
import { createProjectSaveCoordinator } from "@web/lib/editor/debounced-save";
import { shouldApplyConflictReload } from "@web/lib/editor/external-project-changes";
import { ProjectMigrationRequired } from "@web/lib/clients/project-migration-client";
import {
  clearProjectPersistenceIdentity,
  setProjectPersistenceIdentity,
} from "@web/lib/clients/save-project";

const project = {
  meta: { name: "Resources", schemaVersion: 1 },
  fonts: [],
  preferredExportLayoutId: "primary",
  layouts: [{
    id: "primary",
    name: "Primary",
    mode: "isolated",
    screens: [{
      id: "screen",
      name: "Screen",
      platform: "apple",
      device: "iphone",
      locale: "en",
      direction: "ltr",
      artboard: { width: 100, height: 200 },
      background: { type: "image", assetUrl: "assets/background.png", fit: "cover", color: "#ffffff" },
      elements: [{
        id: "image",
        type: "image",
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
        opacity: 1,
        locked: false,
        visible: true,
        assetUrl: "assets/image.png",
        fit: "contain",
        cornerRadius: 0,
      }],
    }],
  }],
} as Project;

const specs = structuredClone(DEFAULT_STORE_SPECS);
specs.platforms.apple.families.iphone.leadStoreSizeId = "lead";
specs.platforms.apple.families.iphone.targets = [{
  id: "lead",
  label: "Lead",
  width: 100,
  height: 200,
  orientation: "portrait",
}];

const brokenFont: FontAsset = {
  family: "Broken",
  weight: 400,
  source: "uploaded",
  path: "assets/fonts/broken.ttf",
};

class ScopedTestFontFace {
  constructor(
    readonly family: string,
    readonly source: ArrayBuffer,
    readonly descriptors: FontFaceDescriptors,
  ) {}

  async load() {
    return this;
  }
}

function successfulDependencies(events: string[] = []) {
  return {
    fetchProject: vi.fn(async () => {
      events.push("project");
      return Response.json(project, {
        headers: { etag: '"revision-1"', "x-project-id": "project-1" },
      });
    }),
    loadImages: vi.fn(async () => {
      events.push("images");
      return new Map([["assets/image.png", {} as HTMLImageElement]]);
    }),
    registerFonts: vi.fn(async () => { events.push("fonts"); }),
    fetchStoreSpecs: vi.fn(async () => {
      events.push("specs");
      return Response.json(specs);
    }),
  };
}

describe("editor resources", () => {
  it("preserves valid editor context only when reapplying the same project identity", () => {
    editorStore.getState().load(project);
    editorStore.getState().select("image", "screen");
    setProjectPersistenceIdentity("project-1", '"revision-0"');
    applyEditorResourceResult({
      project,
      projectId: "project-1",
      revision: '"revision-1"',
      images: new Map(),
      specs,
      fontWarnings: [],
    }, { readLayoutPreference: () => null });

    expect(editorStore.getState().selectedItems).toEqual([{ screenId: "screen", elementId: "image" }]);
    clearProjectPersistenceIdentity();
  });

  it("uses a fresh load when the validated project identity changes", () => {
    editorStore.getState().load(project);
    editorStore.getState().select("image", "screen");
    setProjectPersistenceIdentity("project-old", '"revision-0"');
    applyEditorResourceResult({
      project,
      projectId: "project-new",
      revision: '"revision-1"',
      images: new Map(),
      specs,
      fontWarnings: [],
    }, { readLayoutPreference: () => "primary" });

    expect(editorStore.getState().selectedItems).toEqual([]);
    clearProjectPersistenceIdentity();
  });

  it("returns only project image URLs absent from the current cache", () => {
    const cache = new Map([["assets/background.png", {} as HTMLImageElement]]);
    expect(missingImageUrls(project, cache)).toEqual(["assets/image.png"]);
  });

  it("updates the shared cache before publishing its reactive copy", () => {
    const existing = {} as HTMLImageElement;
    const imported = {} as HTMLImageElement;
    const cache = new Map([["assets/existing.png", existing]]);

    const next = cacheDecodedProjectImage(cache, "assets/imported.png", imported);

    expect(cache.get("assets/imported.png")).toBe(imported);
    expect(next.get("assets/imported.png")).toBe(imported);
    expect(next).not.toBe(cache);
  });

  it("loads and validates required resources without mutating global revision state", async () => {
    const events: string[] = [];
    const dependencies = successfulDependencies(events);

    const result = await loadEditorResources(dependencies);

    expect(result).toMatchObject({
      project,
      projectId: "project-1",
      revision: '"revision-1"',
      specs,
      fontWarnings: [],
    });
    expect(result.images.has("assets/image.png")).toBe(true);
    expect(events).toEqual(["project", "images", "fonts", "specs"]);
    const imageResolver = (dependencies.loadImages.mock.calls[0] as unknown as [
      Project,
      (path: string) => string,
    ])[1];
    const fontResolver = (dependencies.registerFonts.mock.calls[0] as unknown as [
      Project["fonts"],
      (path: string) => string,
    ])[1];
    expect(imageResolver("assets/image.png")).toContain(
      "projectId=project-1&revision=%22revision-1%22&path=assets%2Fimage.png",
    );
    expect(fontResolver("assets/fonts/example.ttf")).toContain(
      "projectId=project-1&revision=%22revision-1%22&path=assets%2Ffonts%2Fexample.ttf",
    );
  });

  it("replaces same-metadata managed fonts when the project resource scope changes", async () => {
    const sharedFont: FontAsset = {
      family: "Shared Project Font",
      weight: 400,
      source: "uploaded",
      path: "assets/fonts/shared.ttf",
    };
    const fontProject = { ...structuredClone(project), fonts: [sharedFont] };
    const registered = new Set<ScopedTestFontFace | object>();
    const unrelatedFace = { family: sharedFont.family, weight: String(sharedFont.weight) };
    registered.add(unrelatedFace);
    const add = vi.fn((face: ScopedTestFontFace) => { registered.add(face); });
    const remove = vi.fn((face: ScopedTestFontFace) => registered.delete(face));
    const fetchFont = vi.fn(async (url: string) => new Response(
      Uint8Array.of(url.includes("project-b") ? 0x42 : 0x41),
    ));
    vi.stubGlobal("FontFace", ScopedTestFontFace);
    vi.stubGlobal("fetch", fetchFont);
    vi.stubGlobal("document", {
      fonts: {
        add,
        delete: remove,
        has: (face: ScopedTestFontFace) => registered.has(face),
        ready: Promise.resolve(),
        load: vi.fn(),
      },
    });
    const dependenciesFor = (projectId: string) => ({
      fetchProject: vi.fn(async () => Response.json(fontProject, {
        headers: { etag: '"shared-revision"', "x-project-id": projectId },
      })),
      loadImages: vi.fn(async () => new Map()),
      fetchStoreSpecs: vi.fn(async () => Response.json(specs)),
    });

    try {
      await loadEditorResources(dependenciesFor("project-a"));
      const firstFace = [...registered].find(
        (face): face is ScopedTestFontFace => face instanceof ScopedTestFontFace,
      )!;
      await loadEditorResources(dependenciesFor("project-b"));

      expect(fetchFont).toHaveBeenCalledTimes(2);
      expect(fetchFont.mock.calls.map(([url]) => url)).toEqual([
        expect.stringContaining("projectId=project-a"),
        expect.stringContaining("projectId=project-b"),
      ]);
      expect(remove).toHaveBeenCalledWith(firstFace);
      expect(remove).not.toHaveBeenCalledWith(unrelatedFace);
      const projectFaces = [...registered].filter(
        (face): face is ScopedTestFontFace => face instanceof ScopedTestFontFace,
      );
      expect(projectFaces).toHaveLength(1);
      expect(new Uint8Array(projectFaces[0]!.source)[0]).toBe(0x42);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    ["missing", null],
    ["weak", 'W/"revision-1"'],
    ["malformed", "revision-1"],
  ])("rejects a %s project ETag before loading resources", async (_label, etag) => {
    const dependencies = successfulDependencies();
    dependencies.fetchProject.mockResolvedValue(Response.json(project, {
      headers: etag === null ? undefined : { etag },
    }));

    await expect(loadEditorResources(dependencies)).rejects.toThrow(/strong ETag/);
    expect(dependencies.loadImages).not.toHaveBeenCalled();
  });

  it("rejects a non-2xx or invalid project before loading dependent resources", async () => {
    const nonSuccess = successfulDependencies();
    nonSuccess.fetchProject.mockResolvedValue(Response.json({ error: "no project" }, { status: 503 }));
    await expect(loadEditorResources(nonSuccess)).rejects.toThrow(/no project/);
    expect(nonSuccess.loadImages).not.toHaveBeenCalled();

    const invalid = successfulDependencies();
    invalid.fetchProject.mockResolvedValue(Response.json({ nope: true }, { headers: { etag: '"revision-1"' } }));
    await expect(loadEditorResources(invalid)).rejects.toThrow();
    expect(invalid.loadImages).not.toHaveBeenCalled();
  });

  it("turns an older project's notice into a question instead of a load error", async () => {
    const plan = { fromVersion: 0, toVersion: 1, steps: [{ from: 0, to: 1, description: "Rename a field" }] };
    const notice = () => Response.json(
      { error: "This project uses schema version 0.", code: "project-migration-required", migration: plan },
      { status: 422, headers: { etag: '"revision-0"', "x-project-id": "project-route" } },
    );
    const dependencies = { ...successfulDependencies(), expectedProjectId: "project-route" };
    dependencies.fetchProject.mockResolvedValue(notice());

    const error = await loadEditorResources(dependencies).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ProjectMigrationRequired);
    expect((error as ProjectMigrationRequired).notice).toEqual({
      projectId: "project-route",
      revision: '"revision-0"',
      plan,
      message: "This project uses schema version 0.",
    });
    expect(dependencies.loadImages).not.toHaveBeenCalled();

    const otherProject = { ...successfulDependencies(), expectedProjectId: "another-project" };
    otherProject.fetchProject.mockResolvedValue(notice());
    const mismatch = await loadEditorResources(otherProject).catch((caught: unknown) => caught);
    expect(mismatch).not.toBeInstanceOf(ProjectMigrationRequired);
    expect((mismatch as Error).message).toMatch(/active project changed/i);
  });

  it("requires an opaque project identifier before loading dependent resources", async () => {
    const dependencies = successfulDependencies();
    dependencies.fetchProject.mockResolvedValue(Response.json(project, {
      headers: { etag: '"revision-1"' },
    }));

    await expect(loadEditorResources(dependencies)).rejects.toThrow(/project identifier/i);
    expect(dependencies.loadImages).not.toHaveBeenCalled();
  });

  it("rejects a route identity mismatch before applying any resource state", async () => {
    editorStore.getState().resetProjectState();
    const dependencies = {
      ...successfulDependencies(),
      expectedProjectId: "project-route",
    };
    const apply = vi.fn(applyEditorResourceResult);

    await expect(runEditorResourceReload({
      serialize: (operation) => operation(),
      load: () => loadEditorResources(dependencies),
      apply,
      isCurrent: () => true,
    })).rejects.toThrow(/active project changed/i);

    expect(dependencies.loadImages).not.toHaveBeenCalled();
    expect(dependencies.registerFonts).not.toHaveBeenCalled();
    expect(dependencies.fetchStoreSpecs).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(editorStore.getState().project).toBeNull();
  });

  it("keeps ordered font registration failures as recoverable warnings", async () => {
    const dependencies = successfulDependencies();
    const secondFont = { ...brokenFont, family: "Also Broken", path: "assets/fonts/also-broken.ttf" };
    const failures = [
      { font: brokenFont, error: new Error("bad bytes") },
      { font: secondFont, error: new Error("missing file") },
    ];
    dependencies.registerFonts.mockRejectedValue(new ProjectFontRegistrationError(failures));

    const result = await loadEditorResources(dependencies);

    expect(result.fontWarnings).toEqual(failures);
    expect(dependencies.fetchStoreSpecs).toHaveBeenCalledOnce();
  });

  it("treats non-font failures and every required image/spec failure as fatal", async () => {
    const imageFailure = successfulDependencies();
    imageFailure.loadImages.mockRejectedValue(new Error("image failed"));
    await expect(loadEditorResources(imageFailure)).rejects.toThrow("image failed");
    expect(imageFailure.fetchStoreSpecs).not.toHaveBeenCalled();

    const fontFailure = successfulDependencies();
    fontFailure.registerFonts.mockRejectedValue(new Error("unexpected font runtime failure"));
    await expect(loadEditorResources(fontFailure)).rejects.toThrow("unexpected font runtime failure");
    expect(fontFailure.fetchStoreSpecs).not.toHaveBeenCalled();

    const specsFailure = successfulDependencies();
    specsFailure.fetchStoreSpecs.mockResolvedValue(Response.json({ error: "specs unavailable" }, { status: 503 }));
    await expect(loadEditorResources(specsFailure)).rejects.toThrow("specs unavailable");

    const invalidSpecs = successfulDependencies();
    invalidSpecs.fetchStoreSpecs.mockResolvedValue(Response.json({ apple: { iphone: "not-an-array" } }));
    await expect(loadEditorResources(invalidSpecs)).rejects.toThrow();
  });

  it("returns only recoverable project-font failures for a font-only retry", async () => {
    const failures = [{ font: brokenFont, error: new Error("still missing") }];
    const registerFonts = vi.fn()
      .mockRejectedValueOnce(new ProjectFontRegistrationError(failures))
      .mockResolvedValueOnce(undefined);

    await expect(loadProjectFontWarnings([brokenFont], registerFonts)).resolves.toEqual(failures);
    await expect(loadProjectFontWarnings([brokenFont], registerFonts)).resolves.toEqual([]);
  });

  it("flushes through the supplied serializer and ignores a delayed stale resource response", async () => {
    const events: string[] = [];
    let releaseSave!: () => void;
    let releaseFetch!: () => void;
    let current = true;
    const saveGate = new Promise<void>((resolve) => { releaseSave = resolve; });
    const fetchGate = new Promise<void>((resolve) => { releaseFetch = resolve; });
    const apply = vi.fn();
    const serialize: EditorResourceSerializer = async <T>(operation: () => Promise<T>) => {
      events.push("save:start");
      await saveGate;
      events.push("save:end");
      return operation();
    };
    const load = vi.fn(async () => {
      events.push("load:start");
      await fetchGate;
      events.push("load:end");
      return {
        project,
        projectId: "project-1",
        revision: '"revision-2"',
        images: new Map(),
        specs,
        fontWarnings: [],
      };
    });

    const reload = runEditorResourceReload({ serialize, load, apply, isCurrent: () => current });
    await vi.waitFor(() => expect(events).toEqual(["save:start"]));
    releaseSave();
    await vi.waitFor(() => expect(events).toEqual(["save:start", "save:end", "load:start"]));
    current = false;
    releaseFetch();

    await expect(reload).resolves.toBe(false);
    expect(apply).not.toHaveBeenCalled();
  });

  it("passes the comparison deadline to both network requests and fences the project read", async () => {
    const { loadImages, registerFonts, fetchProject, fetchStoreSpecs } = successfulDependencies();
    const request = vi.fn().mockImplementationOnce(fetchProject).mockImplementationOnce(fetchStoreSpecs);
    vi.stubGlobal("fetch", request);
    const { signal } = new AbortController();
    try {
      await loadEditorResources({ signal, expectedProjectId: "project-1", loadImages, registerFonts });
      expect(request).toHaveBeenCalledWith("/api/project", { signal, headers: { "x-project-id": "project-1" } });
      expect(request).toHaveBeenCalledWith("/api/store-specs", { signal });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("releases queued saves on abort and ignores resources that finish after the deadline", async () => {
    const controller = new AbortController();
    const coordinator = createProjectSaveCoordinator(async () => undefined, () => project);
    const apply = vi.fn();
    let finish!: () => void;
    const loading = new Promise<void>((resolve) => { finish = resolve; });
    const load = vi.fn(async () => {
      await loading;
      return { project, projectId: "project-1", revision: '"late"', images: new Map(), specs, fontWarnings: [] };
    });
    const reload = runEditorResourceReload({
      serialize: coordinator.runExclusive, signal: controller.signal, load, apply, isCurrent: () => true,
    });
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    const saved = coordinator.runExclusive(async () => "saved");
    controller.abort();
    await expect(reload).rejects.toMatchObject({ name: "AbortError" });
    await expect(saved).resolves.toBe("saved");
    finish();
    await load.mock.results[0]!.value;
    expect(apply).not.toHaveBeenCalled();
  });

  it("skips a conflict reload over an edit made while it loaded and still saves that edit", async () => {
    const previous = editorStore.getState().project;
    const shown = structuredClone(project);
    const edited = structuredClone(project);
    editorStore.setState({ project: shown });
    try {
      const saveFn = vi.fn(async () => undefined);
      const coordinator = createProjectSaveCoordinator(
        saveFn,
        () => editorStore.getState().project ?? undefined,
      );
      coordinator.markPersisted(shown);
      let releaseLoad!: () => void;
      const loadGate = new Promise<void>((resolve) => { releaseLoad = resolve; });
      const apply = vi.fn();
      const seen = editorStore.getState().project;
      expect(shouldApplyConflictReload(seen)).toBe(true);

      const reload = runEditorResourceReload({
        serialize: coordinator.runExclusive,
        load: async () => {
          await loadGate;
          return {
            project,
            projectId: "project-1",
            revision: '"revision-2"',
            images: new Map(),
            specs,
            fontWarnings: [],
          };
        },
        isCurrent: () => true,
        apply: (resources) => { if (shouldApplyConflictReload(seen)) apply(resources); },
      });
      editorStore.setState({ project: edited });
      const queuedSave = coordinator.saveLatest();
      releaseLoad();

      await expect(reload).resolves.toBe(true);
      await queuedSave;
      expect(apply).not.toHaveBeenCalled();
      expect(saveFn.mock.calls).toEqual([[edited]]);
    } finally {
      editorStore.setState({ project: previous });
    }
  });

  it("serializes remount reloads whenever modular editor state already has a project", () => {
    const direct: EditorResourceSerializer = (operation) => operation();
    const flushed: EditorResourceSerializer = (operation) => operation();

    expect(selectEditorResourceSerializer(false, { direct, flushed })).toBe(direct);
    expect(selectEditorResourceSerializer(true, { direct, flushed })).toBe(flushed);
  });
});
