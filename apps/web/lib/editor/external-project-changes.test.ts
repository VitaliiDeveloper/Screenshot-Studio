// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_STORE_SPECS } from "@screenshot-studio/core/export";
import { parseProject, type Project } from "@screenshot-studio/core/model";
import { writeProjectAtomic } from "@screenshot-studio/core/storage";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { GET, PUT } from "@web/app/api/project/route";
import {
  applyEditorResourceResult,
  loadEditorResources,
  runEditorResourceReload,
} from "@web/app/editor/editor-resources";
import {
  applyCaptureImport,
  type CaptureImportTransport,
} from "@web/lib/clients/capture-import-client";
import {
  clearProjectPersistenceIdentity,
  getProjectPersistenceIdentity,
  setProjectPersistenceIdentity,
} from "@web/lib/clients/save-project";
import {
  cancelScheduledSave,
  saveLatestProject,
  saveProjectNow,
  scheduleSave,
  switchActiveProject,
  withDrainedProjectSaves,
  withFlushedProject,
} from "./debounced-save";
import { editorStore } from "./editor-store";
import {
  checkExternalProjectChange,
  projectChangedOnDisk,
  projectFileDiverged,
  shouldApplyExternalReload,
} from "./external-project-changes";

const baseProject = {
  meta: { name: "Original", schemaVersion: 1 },
  fonts: [],
  preferredExportLayoutId: "primary",
  layouts: [{
    id: "primary",
    name: "Primary",
    mode: "isolated",
    screens: [{
      id: "hero", name: "Hero", platform: "apple", device: "iphone", locale: "en",
      artboard: { width: 660, height: 1434 },
      background: { type: "solid", color: "#000000" },
      elements: [],
    }],
  }],
};

let dir: string;
let file: string;

function projectNamed(name: string): Project {
  const project = parseProject(structuredClone(baseProject));
  project.meta.name = name;
  return project;
}

function diskName(): string {
  return JSON.parse(readFileSync(file, "utf8")).meta.name;
}

function editProjectName(name: string): void {
  const project = editorStore.getState().project!;
  editorStore.getState().replaceProject({ ...project, meta: { ...project.meta, name } });
}

/** The editor's own resource load + apply, as the Workspace runs it after a detected change. */
async function reloadEditor(): Promise<void> {
  applyEditorResourceResult(await loadEditorResources({
    loadImages: async () => new Map(),
    registerFonts: async () => undefined,
    fetchStoreSpecs: async () => Response.json(DEFAULT_STORE_SPECS),
  }));
}

beforeEach(async () => {
  dir = await makeTempRoot("external-change-");
  file = join(dir, "app-store-screenshots.json");
  writeFileSync(file, JSON.stringify(baseProject));
  process.env.PROJECT_PATH = file;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const request = new Request(new URL(input, "http://editor.test"), init);
    if (new URL(request.url).pathname !== "/api/project") throw new Error(`Unexpected fetch ${input}`);
    return request.method === "PUT" ? PUT(request) : GET(request);
  });
  await reloadEditor();
});

afterEach(async () => {
  cancelScheduledSave();
  clearProjectPersistenceIdentity();
  editorStore.getState().resetProjectState();
  vi.unstubAllGlobals();
  delete process.env.PROJECT_PATH;
  await removeTempRoots();
});

describe("external project changes", () => {
  it("shows an external agent's write in the open editor without a restart", async () => {
    expect(await checkExternalProjectChange()).toBe("unchanged");

    await writeProjectAtomic(file, projectNamed("Agent rename"));
    const seen = editorStore.getState().project;

    expect(await checkExternalProjectChange()).toBe("changed");
    const resources = await loadEditorResources({
      loadImages: async () => new Map(),
      registerFonts: async () => undefined,
      fetchStoreSpecs: async () => Response.json(DEFAULT_STORE_SPECS),
    });
    expect(shouldApplyExternalReload(seen, resources.revision)).toBe(true);
    applyEditorResourceResult(resources);

    expect(editorStore.getState().project?.meta.name).toBe("Agent rename");
    expect(await checkExternalProjectChange()).toBe("unchanged");
  });

  it("does not mistake the editor's own save for an external change", async () => {
    editProjectName("Editor rename");
    await saveLatestProject();

    expect(diskName()).toBe("Editor rename");
    expect(await checkExternalProjectChange()).toBe("unchanged");
  });

  it("never lets an editor save overwrite an external change", async () => {
    await writeProjectAtomic(file, projectNamed("Agent rename"));
    editProjectName("Stale editor rename");

    await expect(saveLatestProject()).rejects.toThrow(/changed on disk/);

    expect(diskName()).toBe("Agent rename");
    expect(editorStore.getState().saveStatus).toBe("error");
    expect(await checkExternalProjectChange()).toBe("conflict");
    expect(editorStore.getState().project?.meta.name).toBe("Stale editor rename");

    // "Load latest version" swaps in the disk project; later edits build on the agent's change.
    await reloadEditor();
    expect(editorStore.getState().project?.meta.name).toBe("Agent rename");
    const project = editorStore.getState().project!;
    editorStore.getState().replaceProject({
      ...project,
      meta: { ...project.meta, name: `${project.meta.name} + editor` },
    });
    await saveLatestProject();
    expect(diskName()).toBe("Agent rename + editor");
  });

  it("runs resource operations and project switches without re-saving an unchanged copy", async () => {
    await writeProjectAtomic(file, projectNamed("Agent rename"));

    await expect(withFlushedProject(async () => "exported")).resolves.toBe("exported");
    expect(editorStore.getState().saveStatus).toBe("idle");
    await expect(switchActiveProject(async () => "opened")).resolves.toBe("opened");
    expect(diskName()).toBe("Agent rename");
  });

  it("imports captures into the open project after its pending edit and reloads without a save conflict", async () => {
    editProjectName("Edited before import");
    scheduleSave(editorStore.getState().project!);
    const applyRoute: CaptureImportTransport = async (_endpoint, _form, init) => {
      const before = await GET(new Request("http://editor.test/api/project"));
      if (init.headers?.["if-match"] !== before.headers.get("etag")) return new Response(null, { status: 412 });
      await writeProjectAtomic(file, projectNamed(`${diskName()} + captures`));
      const after = await GET(new Request("http://editor.test/api/project"));
      return Response.json({
        project: { sessionId: "session", name: "Imported", sourceKind: "managed-project", capabilities: {} },
        imported: 1,
      }, { headers: { etag: after.headers.get("etag")!, "x-project-id": after.headers.get("x-project-id")! } });
    };
    const request = {
      files: [new File(["png"], "01.png", { type: "image/png" })],
      destination: { kind: "current-project" as const, projectName: "Original", layoutId: "primary" },
    };

    await withFlushedProject(() => applyCaptureImport(request, "a".repeat(64), { transport: applyRoute }));
    await runEditorResourceReload({
      serialize: withDrainedProjectSaves,
      load: () => loadEditorResources({
        loadImages: async () => new Map(),
        registerFonts: async () => undefined,
        fetchStoreSpecs: async () => Response.json(DEFAULT_STORE_SPECS),
      }),
      apply: applyEditorResourceResult,
      isCurrent: () => true,
    });

    expect(diskName()).toBe("Edited before import + captures");
    expect(editorStore.getState().project?.meta.name).toBe("Edited before import + captures");
    expect(editorStore.getState().saveStatus).toBe("idle");
  });

  it("retries a failed save before work that must start from the saved project", async () => {
    const routes = globalThis.fetch;
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    editProjectName("Unsaved edit");
    await expect(saveLatestProject()).rejects.toThrow("offline");
    vi.stubGlobal("fetch", routes);

    await saveProjectNow();

    expect(diskName()).toBe("Unsaved edit");
    expect(editorStore.getState().saveStatus).toBe("saved");
  });

  it("leaves a buffered edit alone so it saves or conflicts instead of being dropped", async () => {
    await writeProjectAtomic(file, projectNamed("Agent rename"));
    const pending = projectFileDiverged();
    editProjectName("Typing");
    scheduleSave(editorStore.getState().project!);

    expect(await pending).toBe(false);
    expect(await projectFileDiverged()).toBe(false);
    expect(await checkExternalProjectChange()).toBe("unchanged");
    expect(editorStore.getState().project?.meta.name).toBe("Typing");

    await expect(scheduleSave.flush()).rejects.toThrow(/changed on disk/);
    expect(diskName()).toBe("Agent rename");
    expect(await checkExternalProjectChange()).toBe("conflict");
  });

  it("skips applying a reload once the editor project changed or already matches disk", async () => {
    await writeProjectAtomic(file, projectNamed("Agent rename"));
    const seen = editorStore.getState().project;
    const resources = await loadEditorResources({
      loadImages: async () => new Map(),
      registerFonts: async () => undefined,
      fetchStoreSpecs: async () => Response.json(DEFAULT_STORE_SPECS),
    });

    editProjectName("Edited while loading");
    expect(shouldApplyExternalReload(seen, resources.revision)).toBe(false);
    expect(shouldApplyExternalReload(editorStore.getState().project, resources.revision)).toBe(true);

    applyEditorResourceResult(resources);
    expect(shouldApplyExternalReload(editorStore.getState().project, resources.revision)).toBe(false);
  });

  it("ignores a half-written project and another project's response", async () => {
    writeFileSync(file, "{\"meta\":");
    expect(await checkExternalProjectChange()).toBe("unchanged");

    await writeProjectAtomic(file, projectNamed("Agent rename"));
    const otherProject = async () => new Response(null, {
      status: 200,
      headers: { etag: "\"other\"", "x-project-id": "other-project" },
    });
    expect(await projectChangedOnDisk(otherProject)).toBe(false);
    expect(await projectChangedOnDisk()).toBe(true);
  });

  it("counts a changed, invalid or removed file after a run, but not another project or no answer", async () => {
    expect(await projectFileDiverged()).toBe(false);
    await writeProjectAtomic(file, projectNamed("Agent rename"));
    expect(await projectFileDiverged()).toBe(true);
    writeFileSync(file, "{\"meta\":");
    expect(await projectFileDiverged()).toBe(true);
    rmSync(file);
    expect(await projectFileDiverged()).toBe(true);
    const otherProject = async () => new Response(null, {
      status: 200,
      headers: { etag: "\"other\"", "x-project-id": "other-project" },
    });
    expect(await projectFileDiverged(otherProject)).toBe(false);
    expect(await projectFileDiverged(async () => { throw new TypeError("offline"); })).toBe(false);
    for (const status of [404, 409, 422, 423, 500, 503]) {
      expect(await projectFileDiverged(async () => new Response(null, { status }))).toBe(false);
    }
  });

  it("only reloads a project response with a confirmed change", async () => {
    const { projectId, revision } = getProjectPersistenceIdentity()!;
    const probe = (status: number, responseProjectId: string, etag = revision) => projectFileDiverged(
      async () => new Response(null, { status, headers: { etag, "x-project-id": responseProjectId } }),
    );

    expect(await probe(200, projectId)).toBe(false);
    expect(await probe(200, projectId, 'W/"weak"')).toBe(false);
    expect(await probe(422, projectId)).toBe(true);
    expect(await probe(422, "another-project")).toBe(false);
    expect(await probe(404, projectId)).toBe(true);
    expect(await probe(404, "another-project")).toBe(false);
    expect(await probe(500, projectId)).toBe(false);
  });

  it("aborts the comparison probe when its workspace is closed", async () => {
    const controller = new AbortController();
    const received = vi.fn();
    const pending = projectFileDiverged(async ({ signal }) => {
      signal?.addEventListener("abort", received);
      return new Response(null, { status: 304 });
    }, controller.signal);
    controller.abort();
    expect(await pending).toBe(false);
    expect(received).toHaveBeenCalledOnce();
  });

  it("discards a comparison response after switching the loaded project", async () => {
    const { projectId, revision } = getProjectPersistenceIdentity()!;
    const pending = projectFileDiverged(async () => new Response(null, {
      status: 422,
      headers: { "x-project-id": projectId },
    }));
    setProjectPersistenceIdentity("another-project", revision);

    expect(await pending).toBe(false);
  });
});
