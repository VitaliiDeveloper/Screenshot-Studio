// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  buildBundleEntries,
  bundlePreflightWarnings,
  encodePortableIdentity,
  leadStoreSizeId,
  parseStoreSpecs,
  parseExportProfile,
  safeLocalePathSegment,
  safeStoreSizePathToken,
  validateBundleArtboards,
  validateBundleFragments,
  type BundleEntry,
  type BundleFilters,
  type StoreSize,
  type StoreSpecs,
} from "@screenshot-studio/core/export";
import {
  assertProjectFontsResolved,
  getLayout,
  getScreen,
  parseScreenPlacement,
  resolveLayoutReference,
  SCREEN_DEVICES_BY_PLATFORM,
  type Project,
  type Screen,
} from "@screenshot-studio/core/model";
import { exportedWith, resolveBrowserChoice } from "./browser-setup.js";
import { closeAll, failWhenServerExits, runWithCleanup } from "./cli-runtime.js";
import { composeContactSheet } from "./contact-sheet.js";
import {
  exportBundle,
  exportScreenToPng,
  resolveTarget,
  withStableProjectExport,
  type ExportBundleProgress,
  type RenderedBundleEntry,
  type StableProjectExportContext,
} from "./export.js";
import { fastlaneBundleEntries, fastlaneSkippedSummary } from "./fastlane-layout.js";
import { pruneStaleFastlaneFiles } from "./fastlane-prune.js";
import { loadProjectSnapshot, resolveProjectPath } from "./project-io.js";
import { createRenderBrowserSession } from "./render-driver.js";
import { publishFileSafely } from "./safe-file-publisher.js";
import { CONTACT_SHEET_FOLDER, contactSheetLegend } from "./sheet-command.js";
import { startRenderHost, type StartRenderHost } from "./render-host-server.js";
import { staleBundleWarning } from "./stale-bundle-files.js";

export type ExportMode =
  | { kind: "single"; screenId: string; sizeId?: string }
  | { kind: "bundle"; filters: BundleFilters };

export interface ExportCommandDependencies {
  /** Hosts /render for this export; defaults to the CLI's own render host. */
  startWebServer?: StartRenderHost;
  exportScreenToPng?: typeof exportScreenToPng;
  exportBundle?: typeof exportBundle;
  onProgress?: (progress: ExportBundleProgress) => void;
  createRenderBrowserSession?: typeof createRenderBrowserSession;
  publishFileSafely?: typeof publishFileSafely;
  log?: (message: string) => void;
  /** Re-lays out the bundle before rendering; `screenshots upload` renders its store plan through it. */
  layoutBundleEntries?: (entries: BundleEntry[]) => BundleEntry[];
}

/** Not part of the dependencies, which the store upload commands pass on to this command. */
export interface ExportCommandOptions {
  /**
   * Only `screenshots export` sets it: a bundle reports each screen that fails, publishes the rest, and
   * returns exit code 1; the fastlane profile reports them all, then rejects and publishes nothing. Off,
   * the first failure rejects and nothing is published, as a store upload needs.
   */
  skipFailedScreens?: boolean;
  /**
   * The editor sets it for its agents' renders: export also writes one downscaled contact sheet per
   * device set to `export/contact-sheets/`, which a vision model reads for about the price of one
   * full-size slide. The store files, bundle, and fastlane tree never include it.
   */
  contactSheets?: boolean;
  /** Store uploads set it to the revision they planned and confirmed from; any other revision is not rendered. */
  expectedRevision?: string;
}

export class ProjectChangedSincePlanError extends Error {}

export interface ExportCommandResult {
  exitCode: 0 | 1;
}

const SUPPORTED_DEVICES = new Set<string>(Object.values(SCREEN_DEVICES_BY_PLATFORM).flat());

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSupportedPlatform(value: string): value is Screen["platform"] {
  return Object.hasOwn(SCREEN_DEVICES_BY_PLATFORM, value);
}

function isSupportedDevice(value: string): value is Screen["device"] {
  return SUPPORTED_DEVICES.has(value);
}

export function resolveExportMode(flags: Record<string, string>): ExportMode {
  const hasBundleFilter = Boolean(flags.platform || flags.device || flags.locale);
  if (flags.screen && hasBundleFilter) {
    throw new Error("--screen cannot be combined with --platform, --device, or --locale");
  }
  if (flags.size && !flags.screen) {
    throw new Error("--size requires --screen; a bundle export always writes every size in the layout");
  }
  if (flags.screen) {
    return { kind: "single", screenId: flags.screen, sizeId: flags.size };
  }

  let platform: Screen["platform"] | undefined;
  if (flags.platform) {
    if (!isSupportedPlatform(flags.platform)) {
      throw new Error(`Unsupported platform filter: ${flags.platform}`);
    }
    platform = flags.platform;
  }

  let device: Screen["device"] | undefined;
  if (flags.device) {
    if (!isSupportedDevice(flags.device)) {
      throw new Error(`Unsupported device filter: ${flags.device}`);
    }
    device = flags.device;
  }
  if (platform && device && !parseScreenPlacement(platform, device)) {
    throw new Error(`Unsupported platform/device filter pair: ${platform}/${device}`);
  }
  return { kind: "bundle", filters: { platform, device, locale: flags.locale } };
}

/** With the longest size and locale segments the name still fits a 255-byte file name. */
const MAX_SCREEN_ID_PATH_TOKEN_LENGTH = 48;

function screenIdPathToken(id: string): string {
  const token = encodePortableIdentity(id);
  return token.length <= MAX_SCREEN_ID_PATH_TOKEN_LENGTH
    ? token
    : `${token.slice(0, 15)}-${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
}

/** The screen token holds no dot, so the last dot before `.png` always starts it and no two ids share a name. */
export function singleExportFilename(
  screen: Pick<Screen, "id" | "platform" | "device" | "locale">,
  target: Pick<StoreSize, "id">,
): string {
  const targetToken = safeStoreSizePathToken(target.id);
  const filename = `${screen.platform}-${screen.device}-${targetToken}-${safeLocalePathSegment(screen.locale)}`
    + `.${screenIdPathToken(screen.id)}.png`;
  if (filename.includes("/") || filename.includes("\\") || filename.includes("\0")) {
    throw new Error(`Unsafe single export filename "${filename}"`);
  }
  return filename;
}

export function singleExportTargetId(
  screen: Pick<Screen, "platform" | "device" | "storeTargetId">,
  explicitSizeId?: string,
  specs?: StoreSpecs,
): string {
  return explicitSizeId ?? screen.storeTargetId ?? (specs
    ? leadStoreSizeId(specs, screen.platform, screen.device)
    : leadStoreSizeId(screen.platform, screen.device));
}

/**
 * The artboard check of a bundle, naming the variant screen that has the requested size when there is
 * one. The lead-migration hint `specs` adds is only right when the size is the screen's own.
 */
function assertSingleArtboard(
  project: Project,
  layoutId: string,
  screen: Screen,
  target: StoreSize,
  specs: StoreSpecs,
  explicitSize: boolean,
): void {
  try {
    validateBundleArtboards([{ screen, target, relativePath: "" }], explicitSize ? undefined : specs);
  } catch (error) {
    const rootId = screen.variantOf ?? screen.id;
    const sibling = getLayout(project, layoutId).screens.find((candidate) => (
      (candidate.variantOf ?? candidate.id) === rootId
      && candidate.id !== screen.id
      && singleExportTargetId(candidate, undefined, specs) === target.id
    ));
    if (!sibling || !(error instanceof Error)) throw error;
    throw new Error(`${error.message} This screen has its own "${target.id}" version: use --screen ${sibling.id}`, { cause: error });
  }
}

/** The exported slides grouped like a store listing shows them: one platform, device, size, and locale. */
function deviceSets(rendered: readonly RenderedBundleEntry[]): { name: string; rendered: RenderedBundleEntry[] }[] {
  const sets = new Map<string, RenderedBundleEntry[]>();
  for (const item of rendered) {
    const { screen, target } = item.entry;
    const name = `${screen.platform}-${screen.device}-${safeStoreSizePathToken(target.id)}-${safeLocalePathSegment(screen.locale)}.png`;
    sets.set(name, [...(sets.get(name) ?? []), item]);
  }
  return [...sets].map(([name, items]) => ({ name, rendered: items }));
}

/** A sheet is a review aid, so failing to write one warns instead of failing an export that is already published. */
async function publishContactSheets(
  context: Pick<StableProjectExportContext, "publish">,
  outDir: string,
  sets: readonly { name: string; rendered: readonly RenderedBundleEntry[] }[],
  publishFile: typeof publishFileSafely,
  log: (message: string) => void,
): Promise<void> {
  for (const { name, rendered } of sets) {
    try {
      const sheet = await composeContactSheet(rendered.map(({ png }) => png));
      const { path } = await context.publish(() => publishFile({
        root: outDir,
        relativePath: `${CONTACT_SHEET_FOLDER}/${name}`,
        bytes: sheet.png,
        replace: true,
      }));
      log(contactSheetLegend(path, sheet.width, sheet.height, rendered.map(({ entry }) => entry.screen.id)));
    } catch (error) {
      log(`Warning: could not write the contact sheet ${name}: ${errorText(error)}`);
    }
  }
}

export async function runExportCommand(
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
  dependencies: ExportCommandDependencies = {},
  { skipFailedScreens = false, contactSheets = false, expectedRevision }: ExportCommandOptions = {},
): Promise<ExportCommandResult> {
  const assertPlannedRevision = ({ revision }: { revision: string }) => {
    if (expectedRevision !== undefined && revision !== expectedRevision) {
      throw new ProjectChangedSincePlanError(
        "The project changed after the upload was planned, so nothing was rendered or changed on the store; run the upload again",
      );
    }
  };
  const startServer = dependencies.startWebServer ?? startRenderHost;
  const exportScreen = dependencies.exportScreenToPng ?? exportScreenToPng;
  const exportBundleOutputs = dependencies.exportBundle ?? exportBundle;
  const createRenderSession = dependencies.createRenderBrowserSession ?? createRenderBrowserSession;
  const publishFile = dependencies.publishFileSafely ?? publishFileSafely;
  const log = dependencies.log ?? console.log;
  const projectPath = resolveProjectPath(flags);
  const storeSpecsPath = flags["store-specs"] ? resolve(flags["store-specs"]) : defaultStoreSpecsPath;
  // An explicit --out is the user's own location, so an existing link there (macOS /tmp) is followed;
  // the default <project>/export stays a no-follow root.
  const explicitOut = flags.out ? resolve(flags.out) : undefined;
  const explicitOutDir = explicitOut && await realpath(explicitOut).catch(() => explicitOut);
  const mode = resolveExportMode(flags);
  const browser = resolveBrowserChoice(flags.browser);
  // fastlane only re-lays out the store bundle, so it stays a CLI profile outside the core list.
  const fastlane = flags.profile === "fastlane";
  const profile = parseExportProfile(fastlane ? undefined : flags.profile);
  const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
  if ((fastlane || profile === "web-share") && mode.kind === "single") {
    throw new Error(`--profile ${flags.profile} requires a bundle export, not --screen`);
  }
  const snapshot = await loadProjectSnapshot(projectPath);
  assertPlannedRevision(snapshot);
  const layoutId = resolveLayoutReference(snapshot.project, flags.layout).id;

  if (mode.kind === "single") {
    const server = await startServer(undefined, { storeSpecsPath });
    await runWithCleanup(async () => {
      await withStableProjectExport(projectPath, async (context) => {
        assertPlannedRevision(context);
        resolveLayoutReference(context.project, layoutId);
        assertProjectFontsResolved(context.project, layoutId);
        const screen = getScreen(context.project, layoutId, mode.screenId);
        const target = await resolveTarget(
          storeSpecsPath,
          screen.platform,
          screen.device,
          singleExportTargetId(screen, mode.sizeId, specs),
        );
        assertSingleArtboard(context.project, layoutId, screen, target, specs, mode.sizeId !== undefined);
        validateBundleFragments(context.project, layoutId, [{ screen }]);
        const outDir = explicitOutDir ?? join(dirname(context.projectPath), "export");
        const relativePath = singleExportFilename(screen, target);
        const png = await failWhenServerExits(server, exportScreen({
          baseUrl: server.url,
          projectPath: context.projectPath,
          projectRevision: context.revision,
          layoutId,
          screenId: mode.screenId,
          target,
          browser,
        }));
        const publication = await context.publish(() => publishFile({
          root: outDir,
          relativePath,
          bytes: png,
          replace: true,
        }));
        log(`Exported ${publication.path} (${target.width}x${target.height})${exportedWith(browser)}`);
        if (contactSheets) {
          await publishContactSheets(context, outDir, [{ name: relativePath, rendered: [{ entry: { screen, target, relativePath }, png }] }], publishFile, log);
        }
      });
    }, () => server.stop());
    return { exitCode: 0 };
  }

  const server = await startServer(undefined, { storeSpecsPath });
  let session: Awaited<ReturnType<typeof createRenderBrowserSession>> | undefined;
  return runWithCleanup(async () => {
    session = await createRenderSession({ browser });
    return withStableProjectExport(projectPath, async (context) => {
      assertPlannedRevision(context);
      resolveLayoutReference(context.project, layoutId);
      assertProjectFontsResolved(context.project, layoutId);
      const failed = new Set<Screen>();
      const onScreenError = (screen: Screen, reason: string) => {
        failed.add(screen);
        log(`Failed: ${reason}  [screen=${screen.id} size=${singleExportTargetId(screen, undefined, specs)} locale=${screen.locale}]`);
      };
      let entries = buildBundleEntries(context.project, layoutId, specs, mode.filters, skipFailedScreens
        ? (screen, error) => onScreenError(screen, errorText(error))
        : undefined);
      // A filtered export covers only part of the tree, so whatever it did not render is not stale.
      const unfiltered = !Object.values(mode.filters).some(Boolean);
      const prune = fastlane && unfiltered;
      if (fastlane) {
        if (!prune) log("Warning: a filtered fastlane export removes nothing, so stale files may remain");
        const layout = fastlaneBundleEntries(entries);
        const skippedSummary = fastlaneSkippedSummary(layout.skipped);
        if (skippedSummary) log(skippedSummary);
        if (layout.entries.length === 0) throw new Error("No selected screen has a fastlane upload slot");
        entries = layout.entries;
      }
      if (dependencies.layoutBundleEntries) entries = dependencies.layoutBundleEntries(entries);
      const warnings = bundlePreflightWarnings(entries, specs);
      if (skipFailedScreens) {
        entries = entries.filter((entry) => {
          try {
            validateBundleArtboards([entry], specs);
            validateBundleFragments(context.project, layoutId, [entry]);
            return true;
          } catch (error) {
            onScreenError(entry.screen, errorText(error));
            return false;
          }
        });
        if (entries.length === 0) throw new Error("No file could be rendered");
      } else {
        validateBundleArtboards(entries, specs);
        validateBundleFragments(context.project, layoutId, entries);
      }
      for (const warning of warnings) log(`Warning: ${warning.message}`);
      const outDir = explicitOutDir ?? join(dirname(context.projectPath), "export");
      let published: readonly RenderedBundleEntry[] = [];
      const zipPath = await failWhenServerExits(server, exportBundleOutputs({
        baseUrl: server.url,
        projectPath: context.projectPath,
        projectRevision: context.revision,
        layoutId,
        outDir,
        entries,
        renderSession: session!,
        onProgress: dependencies.onProgress,
        publicationGuard: async (publish) => {
          // deliver and supply upload whatever the tree holds, so a partial one could reach a store.
          if (fastlane && failed.size > 0) {
            throw new Error(`${failed.size} screenshot${failed.size === 1 ? "" : "s"} failed, so nothing was written or removed: `
              + "a fastlane tree must be complete");
          }
          return context.publish(async () => {
            const zipPath = await publish();
            if (prune) {
              const published = entries.map(({ relativePath }) => relativePath);
              await pruneStaleFastlaneFiles({ outDir, published, specs, log });
            }
            return zipPath;
          });
        },
        profile,
        project: context.project,
        ...(skipFailedScreens && { onEntryError: (entry, message) => onScreenError(entry.screen, message) }),
        ...(contactSheets && { onPublished: (rendered) => { published = rendered; } }),
      }));
      const written = entries.filter(({ screen }) => !failed.has(screen));
      log(`Exported ${written.length} screenshots to ${outDir}${exportedWith(browser)}`);
      log(`Wrote bundle ${zipPath}`);
      if (contactSheets) await publishContactSheets(context, outDir, deviceSets(published), publishFile, log);
      if (unfiltered && !fastlane && profile === "store-bundle" && !dependencies.layoutBundleEntries) {
        const stale = await staleBundleWarning(outDir, written.map(({ relativePath }) => relativePath));
        if (stale) log(stale);
      }
      if (failed.size === 0) return { exitCode: 0 };
      log(`${failed.size} of ${written.length + failed.size} screenshots could not be exported`);
      return { exitCode: 1 };
    });
  }, () => closeAll([
    ...(session ? [() => session!.close()] : []),
    () => server.stop(),
  ]));
}
