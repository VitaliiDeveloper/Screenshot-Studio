// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  getScreen,
  type Project,
} from "@screenshot-studio/core/model";
import {
  parseStoreSpecs,
  findStoreTarget,
  type StoreSize,
  type BundleEntry,
  type ExportProfile,
} from "@screenshot-studio/core/export";
import {
  readIdentifiedProjectSnapshot,
  resolveExistingProjectPath,
  withProjectMutation,
  type ProjectFileIdentity,
  type ProjectLockOptions,
} from "@screenshot-studio/core/storage";
import type { BrowserChoice } from "./browser-setup.js";
import { createRenderBrowserSession, renderScreenToPng, type RenderBrowserSession } from "./render-driver.js";
import { renderStoreReadyPng } from "./store-ready-png.js";
import { writeBundleOutputs, type RenderedBundleEntry } from "./bundle-publisher.js";
import { buildWebSharePackage } from "./web-share.js";
import { loadProjectSnapshot } from "./project-io.js";

export { writeBundleOutputs, type RenderedBundleEntry };

export interface StableProjectExportContext {
  projectPath: string;
  project: Project;
  revision: string;
  publish<T>(operation: () => Promise<T>): Promise<T>;
}

function sameProjectIdentity(left: ProjectFileIdentity, right: ProjectFileIdentity): boolean {
  return left.device === right.device && left.inode === right.inode;
}

/**
 * Holds the canonical project mutation lease for one export and exposes a guarded publication
 * boundary. The render host remains lock-free and is pinned separately by `revision`; immediately
 * before output publication, `publish()` reopens the project and verifies exact bytes and identity.
 */
export async function withStableProjectExport<T>(
  projectPath: string,
  operation: (context: StableProjectExportContext) => Promise<T>,
  lockOptions: ProjectLockOptions = {},
): Promise<T> {
  const canonicalProjectPath = await resolveExistingProjectPath(projectPath);
  return withProjectMutation(canonicalProjectPath, async () => {
    const initial = await readIdentifiedProjectSnapshot(canonicalProjectPath);
    let active = true;
    const publications: Promise<unknown>[] = [];
    const publish = async <Result>(publication: () => Promise<Result>): Promise<Result> => {
      if (!active) throw new Error("Project export lease is no longer active");
      const task = (async () => {
        const current = await readIdentifiedProjectSnapshot(canonicalProjectPath);
        if (!active) throw new Error("Project export lease is no longer active");
        if (current.revision !== initial.revision) {
          throw new Error(
            `Project revision changed before export publication: expected ${initial.revision}, found ${current.revision}`,
          );
        }
        if (!sameProjectIdentity(current.identity, initial.identity)) {
          throw new Error("Project file identity changed before export publication");
        }
        return publication();
      })();
      publications.push(task);
      return task;
    };

    let result: T | undefined;
    let primaryError: unknown;
    let hasPrimaryError = false;
    try {
      result = await operation({
        projectPath: canonicalProjectPath,
        project: initial.project,
        revision: initial.revision,
        publish,
      });
    } catch (error) {
      primaryError = error;
      hasPrimaryError = true;
    }

    // A Promise.race at the caller may stop awaiting a render/export promise after the server
    // exits. Invalidate guards first, then keep the lease until every publication that already
    // crossed this boundary settles. A losing promise can therefore neither publish late nor keep
    // mutating outputs after the lease is released.
    active = false;
    const publicationResults = await Promise.allSettled(publications);
    const publicationErrors = publicationResults.flatMap((publicationResult) => (
      publicationResult.status === "rejected"
        && (!hasPrimaryError || publicationResult.reason !== primaryError)
        ? [publicationResult.reason]
        : []
    ));
    if (hasPrimaryError) {
      if (publicationErrors.length > 0) {
        throw new AggregateError(
          [primaryError, ...publicationErrors],
          `${primaryError instanceof Error ? primaryError.message : String(primaryError)}; export publication failed while closing its lease`,
          { cause: primaryError },
        );
      }
      throw primaryError;
    }
    if (publicationErrors.length === 1) throw publicationErrors[0];
    if (publicationErrors.length > 1) {
      throw new AggregateError(publicationErrors, "Multiple export publications failed");
    }
    return result!;
  }, lockOptions);
}

/**
 * Export orchestration (Node side). Renders a screen through the served web renderer, then does
 * the store post-processing that must happen off-canvas: strip alpha (stores reject
 * transparency) and assert exact target dimensions (docs/architecture.md). One export path,
 * shared by the CLI command and the parity harness — the same result the UI button must match.
 */
export interface ExportScreenOptions {
  baseUrl: string;
  projectPath: string;
  projectRevision: string;
  layoutId: string;
  screenId: string;
  target: StoreSize;
  headless?: boolean;
  browser?: BrowserChoice;
  /** Aborting closes the one-shot render browser at once; the export then rejects with `signal.reason`. */
  signal?: AbortSignal;
}

export interface ExportBundleRendering {
  attempted: number;
  written: number;
  /** True when `shouldStop` ended rendering before every entry was attempted. */
  stopped: boolean;
}

export type ExportBundleProgress =
  | { phase: "rendering"; completed: number; total: number }
  | { phase: "packaging"; completed: number; total: number };

/**
 * Closes `session` as soon as `signal` aborts, once, however many times its owner closes it
 * afterwards. Closing the browser fails a pending page call, and renders started after the abort
 * reject with `signal.reason`.
 */
export function closeSessionOnAbort(session: RenderBrowserSession, signal: AbortSignal): RenderBrowserSession {
  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    signal.removeEventListener("abort", onAbort);
    closing ??= session.close();
    return closing;
  }
  function onAbort(): void {
    void close().catch(() => undefined);
  }
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });
  return {
    renderScreenToPng: async (options) => {
      signal.throwIfAborted();
      return session.renderScreenToPng(options);
    },
    close,
  };
}

/** Render + flatten + verify one screen, returning a store-ready PNG buffer. */
export async function exportScreenToPng(opts: ExportScreenOptions): Promise<Buffer> {
  const { baseUrl, projectPath, projectRevision, layoutId, screenId, target, headless, browser, signal } = opts;
  signal?.throwIfAborted();
  // The one-shot render owns its browser, so the abort reaches it through the session it creates.
  const createSession: typeof createRenderBrowserSession = signal
    ? async (options) => closeSessionOnAbort(await createRenderBrowserSession(options), signal)
    : createRenderBrowserSession;
  try {
    const snapshot = await loadProjectSnapshot(projectPath);
    if (snapshot.revision !== projectRevision) {
      throw new Error(
        `Project revision changed before export: expected ${projectRevision}, found ${snapshot.revision}`,
      );
    }
    const screen = getScreen(snapshot.project, layoutId, screenId);

    return await renderStoreReadyPng({
      screen,
      target,
      projectRoot: dirname(projectPath),
      render: (pixelRatio) => renderScreenToPng({
        baseUrl,
        projectPath,
        projectRevision,
        layoutId,
        screenId,
        pixelRatio,
        requireImages: true,
        headless,
        browser,
      }, { createSession }),
    });
  } catch (error) {
    // A render failed by the abort's browser close reports the cancellation, not the closed page.
    signal?.throwIfAborted();
    throw error;
  }
}

/** Resolve a target store size for a screen from store-specs.json. */
export async function resolveTarget(
  storeSpecsPath: string,
  platform: string,
  device: string,
  sizeId: string,
): Promise<StoreSize> {
  const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
  return findStoreTarget(specs, platform, device, sizeId);
}

export async function exportBundle({
  baseUrl,
  projectPath,
  projectRevision,
  layoutId,
  outDir,
  entries,
  renderSession,
  publicationGuard,
  onProgress,
  onEntryError,
  shouldStop,
  onRendered,
  onPublished,
  signal,
  profile = "store-bundle",
  project,
}: {
  baseUrl: string;
  projectPath: string;
  projectRevision: string;
  layoutId: string;
  outDir: string;
  entries: BundleEntry[];
  renderSession: Pick<RenderBrowserSession, "renderScreenToPng">;
  publicationGuard: <T>(publish: () => Promise<T>) => Promise<T>;
  onProgress?: (progress: ExportBundleProgress) => void;
  /** When given, a failed entry is reported here and skipped instead of failing the whole bundle. */
  onEntryError?: (entry: BundleEntry, message: string, error: unknown) => void;
  /** Checked before each entry; once true, the files rendered so far are packaged. */
  shouldStop?: () => boolean;
  /** Reported once rendering ends, before packaging; the one account of what a stop cut short. */
  onRendered?: (rendering: ExportBundleRendering) => void;
  /** Called with the published PNGs, so a caller can derive files from the same bytes without reading them back. */
  onPublished?: (rendered: readonly RenderedBundleEntry[]) => void;
  /**
   * Cancels the export: checked before each entry and before packaging, and a render failed after the
   * abort (its owner closes the session) rejects with `signal.reason` instead of counting as a failed
   * entry. Unlike `shouldStop`, nothing is packaged.
   */
  signal?: AbortSignal;
  profile?: ExportProfile;
  project?: Project;
}): Promise<string> {
  const rendered: RenderedBundleEntry[] = [];
  let attempted = 0;
  onProgress?.({ phase: "rendering", completed: 0, total: entries.length });

  for (const entry of entries) {
    signal?.throwIfAborted();
    if (shouldStop?.()) break;
    try {
      const png = await renderStoreReadyPng({
        screen: entry.screen,
        target: entry.target,
        projectRoot: dirname(projectPath),
        render: (pixelRatio) => renderSession.renderScreenToPng({
          baseUrl,
          projectPath,
          projectRevision,
          layoutId,
          screenId: entry.screen.id,
          pixelRatio,
          requireImages: true,
        }),
      });
      rendered.push({ entry, png });
    } catch (err) {
      signal?.throwIfAborted();
      const message = err instanceof Error ? err.message : String(err);
      if (!onEntryError) {
        throw new Error(`Failed to export screen "${entry.screen.id}" target "${entry.target.id}": ${message}`, {
          cause: err,
        });
      }
      onEntryError(entry, message, err);
    }
    attempted += 1;
    onProgress?.({ phase: "rendering", completed: attempted, total: entries.length });
  }

  signal?.throwIfAborted();
  onRendered?.({ attempted, written: rendered.length, stopped: attempted < entries.length });
  if (rendered.length === 0 && entries.length > 0) {
    throw new Error(attempted < entries.length
      ? "Export stopped before any file was rendered"
      : "No file could be rendered");
  }
  onProgress?.({ phase: "packaging", completed: attempted, total: entries.length });

  if (profile === "web-share") {
    if (!project) throw new Error("Web Share export requires the validated project snapshot");
    const webShare = buildWebSharePackage(project, rendered);
    const zipPath = await publicationGuard(() => writeBundleOutputs({
      outDir,
      entries: webShare.screenshots,
      extraFiles: webShare.extraFiles,
      zipFilename: "web-share-package.zip",
    }));
    onPublished?.(rendered);
    return zipPath;
  }
  const zipPath = await publicationGuard(() => writeBundleOutputs({ outDir, entries: rendered }));
  onPublished?.(rendered);
  return zipPath;
}
