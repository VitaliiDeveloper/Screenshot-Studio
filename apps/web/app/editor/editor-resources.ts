// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseProject, type Project } from "@screenshot-studio/core/model";
import {
  registerProjectFonts,
  type FontRegistrationFailure,
} from "@screenshot-studio/core/fonts";
import type { ImageCache } from "@screenshot-studio/core/assets";
import { parseStoreSpecs, type StoreSpecs } from "@screenshot-studio/core/export";
import { editorStore } from "@web/lib/editor/editor-store";
import {
  readActiveLayoutPreference,
  writeActiveLayoutPreference,
} from "@web/lib/editor/editor-layout-preference";
import {
  createProjectAssetResolver,
  getProjectPersistenceIdentity,
  requireProjectRevision,
  setProjectPersistenceIdentity,
  type ProjectAssetResolver,
} from "@web/lib/clients/save-project";
import {
  cancelScheduledSave,
  markProjectPersisted,
  withDrainedProjectSaves,
  withFlushedProject,
} from "@web/lib/editor/debounced-save";
import {
  EXTERNAL_CHANGE_TIMEOUT_MS,
  shouldApplyConflictReload,
  shouldApplyExternalReload,
} from "@web/lib/editor/external-project-changes";
import {
  loadAllProjectImages,
  useEditorImageCache,
} from "./use-editor-image-cache";
import {
  loadProjectFontWarnings,
  useEditorFontWarnings,
} from "./use-editor-font-warnings";
import { responseError } from "@web/lib/json-response";
import {
  ProjectMigrationRequired,
  readProjectMigrationNotice,
  type ProjectMigrationNotice,
} from "@web/lib/clients/project-migration-client";

export {
  cacheDecodedProjectImage,
  missingImageUrls,
} from "./use-editor-image-cache";
export { loadProjectFontWarnings } from "./use-editor-font-warnings";

export interface EditorResourceResult {
  project: Project;
  projectId: string;
  revision: string;
  images: ImageCache;
  specs: StoreSpecs;
  fontWarnings: FontRegistrationFailure[];
}

export interface EditorResourceDependencies {
  expectedProjectId?: string;
  signal?: AbortSignal;
  fetchProject?: () => Promise<Response>;
  loadImages?: (project: Project, resolveAsset: ProjectAssetResolver) => Promise<ImageCache>;
  registerFonts?: (
    fonts: Project["fonts"],
    resolveAsset: ProjectAssetResolver,
  ) => Promise<void>;
  fetchStoreSpecs?: () => Promise<Response>;
}

export type EditorResourceSerializer = <T>(operation: () => Promise<T>) => Promise<T>;

export interface EditorResourceReloadOptions {
  serialize: EditorResourceSerializer;
  signal?: AbortSignal;
  load: () => Promise<EditorResourceResult>;
  apply: (resources: EditorResourceResult) => void;
  isCurrent: () => boolean;
}

export function applyEditorResourceResult(
  resources: EditorResourceResult,
  dependencies: {
    readLayoutPreference?: (projectId: string) => string | null;
  } = {},
): void {
  const sameProject = getProjectPersistenceIdentity()?.projectId === resources.projectId
    && editorStore.getState().project !== null;
  setProjectPersistenceIdentity(resources.projectId, resources.revision);
  markProjectPersisted(resources.project);
  if (sameProject) {
    editorStore.getState().reloadProject(resources.project);
    return;
  }
  const activeLayoutId = (dependencies.readLayoutPreference ?? readActiveLayoutPreference)(
    resources.projectId,
  );
  editorStore.getState().load(resources.project, activeLayoutId ?? undefined);
}

const runDirectly: EditorResourceSerializer = (operation) => operation();

export function selectEditorResourceSerializer(
  projectLoaded: boolean,
  serializers: {
    direct?: EditorResourceSerializer;
    flushed?: EditorResourceSerializer;
  } = {},
): EditorResourceSerializer {
  return projectLoaded
    ? serializers.flushed ?? withFlushedProject
    : serializers.direct ?? runDirectly;
}

export async function runEditorResourceReload(
  options: EditorResourceReloadOptions,
): Promise<boolean> {
  return options.serialize(async () => {
    const { signal } = options;
    signal?.throwIfAborted();
    // Image decoding and font readiness can outlive a fetch. Release the save queue on abort.
    const resources = signal ? await Promise.race([
      options.load(),
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    ]) : await options.load();
    signal?.throwIfAborted();
    if (!options.isCurrent()) return false;
    options.apply(resources);
    return true;
  });
}

class ProjectFileError extends Error {}

export async function loadEditorResources(
  dependencies: EditorResourceDependencies = {},
): Promise<EditorResourceResult> {
  const { signal, expectedProjectId } = dependencies;
  const fetchProject = dependencies.fetchProject ?? (() => fetch("/api/project", {
    signal,
    headers: signal && expectedProjectId ? { "x-project-id": expectedProjectId } : undefined,
  }));
  const loadImages = dependencies.loadImages
    ?? loadAllProjectImages;
  const registerFonts = dependencies.registerFonts
    ?? registerProjectFonts;
  const fetchStoreSpecs = dependencies.fetchStoreSpecs ?? (() => fetch("/api/store-specs", { signal }));

  const projectResponse = await fetchProject();
  if (!projectResponse.ok) {
    const migration = await readProjectMigrationNotice(projectResponse);
    if (migration) {
      if (dependencies.expectedProjectId && migration.projectId !== dependencies.expectedProjectId) {
        throw new Error("The active project changed before Workspace resources could load.");
      }
      throw new ProjectMigrationRequired(migration);
    }
    const error = await responseError(projectResponse, `Failed to load project (${projectResponse.status})`);
    if ((projectResponse.status === 404 || projectResponse.status === 422)
      && projectResponse.headers.get("x-project-id") === expectedProjectId) {
      throw new ProjectFileError(error.message);
    }
    throw error;
  }
  const revision = requireProjectRevision(projectResponse.headers.get("etag"));
  const projectId = projectResponse.headers.get("x-project-id")?.trim();
  if (!projectId) throw new Error("Project response is missing its project identifier");
  if (dependencies.expectedProjectId && projectId !== dependencies.expectedProjectId) {
    throw new Error("The active project changed before Workspace resources could load.");
  }
  const project = parseProject(await projectResponse.json());
  const resolveAsset = createProjectAssetResolver({ projectId, revision });
  const images = await loadImages(project, resolveAsset);
  signal?.throwIfAborted();

  const fontWarnings = await loadProjectFontWarnings(
    project.fonts,
    (fonts) => registerFonts(fonts, resolveAsset),
  );

  const specsResponse = await fetchStoreSpecs();
  if (!specsResponse.ok) throw await responseError(specsResponse, `Failed to load store specs (${specsResponse.status})`);
  const specs = parseStoreSpecs(await specsResponse.json());

  return { project, projectId, revision, images, specs, fontWarnings };
}

export function useEditorResources(expectedProjectId: string) {
  const [error, setError] = useState<string | null>(null);
  const [migration, setMigration] = useState<ProjectMigrationNotice | null>(null);
  const [specs, setSpecs] = useState<StoreSpecs | null>(null);
  const [reloading, setReloading] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const resourceGeneration = useRef(0);
  const projectId = useRef<string | null>(null);
  const {
    images,
    reset: resetImages,
    replace: replaceImages,
    cacheImage,
  } = useEditorImageCache(resourceGeneration);
  const {
    fontWarnings,
    fontRetrying,
    reset: resetFontWarnings,
    cancel: cancelFontLoads,
    replace: replaceFontWarnings,
    retryFonts,
  } = useEditorFontWarnings(setError);

  const startReload = useCallback(async (
    serialize: EditorResourceSerializer,
    {
      keepCurrent = false,
      shouldApply = () => true,
      background = false,
      comparisonSignal,
    }: {
      keepCurrent?: boolean;
      shouldApply?: (resources: EditorResourceResult) => boolean;
      background?: boolean;
      comparisonSignal?: AbortSignal;
    } = {},
  ) => {
    const generation = ++resourceGeneration.current;
    setError(null);
    setMigration(null);
    if (!keepCurrent) {
      resetImages();
      setSpecs(null);
      resetFontWarnings();
    }
    setReloading(true);
    try {
      const signal = background ? AbortSignal.timeout(EXTERNAL_CHANGE_TIMEOUT_MS) : comparisonSignal;
      return await runEditorResourceReload({
        serialize,
        signal,
        load: () => loadEditorResources({ expectedProjectId, signal }),
        isCurrent: () => resourceGeneration.current === generation,
        apply: (resources) => {
          if (!shouldApply(resources)) return;
          // A revision becomes globally usable only after every required resource validated and this
          // generation won. Cancelled or delayed fetches cannot roll the save coordinator backwards.
          applyEditorResourceResult(resources);
          projectId.current = resources.projectId;
          setActiveProjectId(resources.projectId);
          replaceImages(resources.images);
          setSpecs(resources.specs);
          replaceFontWarnings(resources.fontWarnings);
        },
      });
    } catch (error: unknown) {
      const confirmed = error instanceof ProjectFileError || error instanceof ProjectMigrationRequired;
      if (resourceGeneration.current === generation && !background && (!comparisonSignal || confirmed)) {
        if (error instanceof ProjectMigrationRequired) setMigration(error.notice);
        else setError((error as Error).message);
      }
      return false;
    } finally {
      if (resourceGeneration.current === generation) setReloading(false);
    }
  }, [expectedProjectId, replaceFontWarnings, replaceImages, resetFontWarnings, resetImages]);

  useEffect(() => editorStore.subscribe((state, previous) => {
    const currentProjectId = projectId.current;
    if (
      currentProjectId
      && state.activeLayoutId
      && state.activeLayoutId !== previous.activeLayoutId
    ) {
      writeActiveLayoutPreference(currentProjectId, state.activeLayoutId);
    }
  }), []);

  const cancelLoads = useCallback(() => {
    ++resourceGeneration.current;
    cancelFontLoads();
  }, [cancelFontLoads]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        void startReload(selectEditorResourceSerializer(editorStore.getState().project !== null));
      }
    });
    return () => {
      active = false;
      cancelLoads();
    };
  }, [cancelLoads, startReload]);

  const retry = useCallback(() => {
    if (reloading) return;
    const serialize = selectEditorResourceSerializer(editorStore.getState().project !== null);
    void startReload(serialize);
  }, [reloading, startReload]);

  const reload = useCallback(() => startReload(
    selectEditorResourceSerializer(editorStore.getState().project !== null),
  ), [startReload]);

  // An edit made while the latest version loads keeps its queued save, which If-Match rejects, so the
  // conflict stays for the user to resolve again.
  const loadLatestOverConflict = useCallback(() => {
    const seen = editorStore.getState().project;
    cancelScheduledSave();
    return startReload(withDrainedProjectSaves, {
      keepCurrent: true,
      shouldApply: () => shouldApplyConflictReload(seen),
    });
  }, [startReload]);

  // A background pickup must not cancel or overwrite an edit made meanwhile: that edit saves, gets
  // rejected by If-Match, and the user resolves the conflict instead.
  const reloadExternalChange = useCallback((seen: Project | null, comparisonSignal?: AbortSignal) => startReload(withDrainedProjectSaves, {
    keepCurrent: true,
    shouldApply: (resources) => shouldApplyExternalReload(seen, resources.revision),
    // Only the background poll retries invalid files silently.
    background: !comparisonSignal,
    comparisonSignal,
  }), [startReload]);

  const reloadFromDisk = useCallback((comparisonSignal?: AbortSignal) => {
    if (comparisonSignal) return reloadExternalChange(editorStore.getState().project, comparisonSignal);
    // After an edit or Undo the client copy is stale and flushing it would fail its If-Match.
    cancelScheduledSave();
    return startReload(withDrainedProjectSaves, { keepCurrent: true });
  }, [reloadExternalChange, startReload]);

  return {
    error,
    migration,
    images,
    specs,
    fontWarnings,
    retry,
    reload,
    reloadFromDisk,
    loadLatestOverConflict,
    reloadExternalChange,
    cacheImage,
    reloading,
    retryFonts,
    fontRetrying,
    activeProjectId,
  };
}
