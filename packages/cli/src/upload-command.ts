// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  buildBundleEntries,
  bundlePreflightWarnings,
  parseStoreSpecs,
  validateBundleArtboards,
  validateBundleFragments,
  type BundleEntry,
} from "@screenshot-studio/core/export";
import { resolveLayoutReference } from "@screenshot-studio/core/model";
import { runExportCommand, type ExportCommandDependencies } from "./export-command.js";
import {
  createGooglePlayClient,
  GOOGLE_PLAY_ENDPOINTS,
  GooglePlayRequestError,
  googlePlayAccessToken,
  readGooglePlayServiceAccount,
  type GooglePlayEndpoints,
} from "./google-play-client.js";
import { loadProjectSnapshot, resolveProjectPath } from "./project-io.js";
import { rejectFlagsOutsideSubcommand } from "./command-flags.js";
import {
  googlePlaySlotKey,
  googlePlayUploadPlan,
  skippedFamilies,
  type GooglePlayUploadPlan,
  type RemoteImage,
} from "./store-upload-plan.js";
import { requireConfirmation, type SavedStoreKeys } from "./saved-store-keys.js";
import { GOOGLE_PLAY_SERVICE_ACCOUNT_ENV, MICROSOFT_STORE_CREDENTIALS_ENV } from "./store-credential-env.js";

export { GOOGLE_PLAY_SERVICE_ACCOUNT_ENV };

export const UPLOAD_USAGE = [
  "Usage: screenshots upload --store apple [--key-id <id> --issuer-id <id> --key-path <path>] [--version <string>] [options]",
  "       screenshots upload --store google [--service-account <path>] [--changes-not-sent-for-review] [options]",
  "       screenshots upload --store microsoft [--credentials <path>] [options]",
  "Options: [--project <path>] [--layout <id>] [--store-specs <path>] [--dry-run] [--json]",
  "Human-only: agents never run it. It replaces the current screenshots of every slot it touches.",
  "--dry-run prints the plan offline and needs no key.",
  "Key flags also come from APP_STORE_CONNECT_KEY_ID, APP_STORE_CONNECT_ISSUER_ID and APP_STORE_CONNECT_KEY_PATH,",
  `${GOOGLE_PLAY_SERVICE_ACCOUNT_ENV}, or ${MICROSOFT_STORE_CREDENTIALS_ENV}. Without any of them it uses the key saved by store-key or the`,
  "editor, after you confirm the plan in the terminal.",
].join("\n");

/** Set by the editor for every agent it spawns; `screenshots upload` and `store-key` refuse to run under it. */
export const AGENT_MARKER_ENV = "SCREENSHOT_STUDIO_AGENT";

export interface UploadCommandDependencies extends ExportCommandDependencies {
  env?: NodeJS.ProcessEnv;
  fetch?: typeof fetch;
  endpoints?: GooglePlayEndpoints;
  /** Runs once credentials are known to be usable, before rendering (the CLI checks for browsers here). */
  prepareRender?: () => Promise<void>;
  /** Preflight warnings go here (stderr by default) so `--json` stdout stays one report. */
  warn?: (message: string) => void;
  requestTimeoutMs?: number;
  /** Used only when no key flag or variable is given, and only after a person confirms the plan. */
  savedKeys?: SavedStoreKeys;
}

/** A key flag of the other store would otherwise be ignored, and the saved key used in its place. */
export function rejectOtherStoreFlags(flags: Record<string, string>): void {
  rejectFlagsOutsideSubcommand("upload --store", flags.store, flags, {
    "service-account": ["google"],
    "changes-not-sent-for-review": ["google"],
    "key-id": ["apple"],
    "issuer-id": ["apple"],
    "key-path": ["apple"],
    version: ["apple"],
    credentials: ["microsoft"],
  });
}

export function refuseAgentUpload(env: NodeJS.ProcessEnv = process.env, command = "upload"): void {
  if (env[AGENT_MARKER_ENV] !== undefined) {
    throw new Error(
      `screenshots ${command} is a human-only action and does not run in an agent session (${AGENT_MARKER_ENV} is set). Run it yourself in a terminal.`,
    );
  }
}

interface UploadReport {
  store: "google";
  packageName: string;
  layoutId: string;
  dryRun: boolean;
  committed: boolean;
  plan: GooglePlayUploadPlan;
}

function planLines({ packageName, layoutId, plan }: Pick<UploadReport, "packageName" | "layoutId" | "plan">): string[] {
  const lines = [`Google Play ${packageName} (layout ${layoutId})`];
  for (const locale of plan.locales) {
    for (const { imageType, upload, replace } of locale.slots) {
      const replaced = replace === null ? "replaces every current image" : `replaces ${replace.length} current`;
      lines.push(`${locale.locale} ${imageType}: upload ${upload.map(({ screenId }) => screenId).join(", ")} (${replaced})`);
    }
    lines.push(`${locale.locale} untouched: ${locale.untouchedSlots.join(", ")}`);
  }
  lines.push(plan.untouchedLocales === null
    ? "Other store locales are untouched"
    : `Untouched locales: ${plan.untouchedLocales.join(", ") || "(none)"}`);
  if (plan.skipped.length > 0) lines.push(`Skipped, no Google Play slot: ${skippedFamilies(plan.skipped)}`);
  return lines;
}

function formatReport(report: UploadReport, json: boolean): string {
  const { plan } = report;
  if (json) {
    return JSON.stringify({
      store: report.store,
      packageName: report.packageName,
      layoutId: report.layoutId,
      dryRun: report.dryRun,
      committed: report.committed,
      locales: plan.locales.map((locale) => ({
        ...locale,
        slots: locale.slots.map(({ imageType, upload, replace }) => ({
          imageType,
          upload: upload.map(({ screenId, screenName, sizeId }) => ({ screenId, screenName, sizeId })),
          replace,
        })),
      })),
      untouchedLocales: plan.untouchedLocales,
      skipped: plan.skipped.map(({ screen, target }) => ({
        screenId: screen.id, platform: screen.platform, device: screen.device, sizeId: target.id,
      })),
    }, null, 2);
  }
  const lines = planLines(report);
  const uploaded = plan.entries.length;
  lines.push(report.dryRun
    ? "Dry run: no edit was created"
    : `Committed one edit with ${uploaded} image${uploaded === 1 ? "" : "s"}`);
  return lines.join("\n");
}

/** Abandons the open edit and rethrows; an uncommitted edit never changes the store listing. */
async function abandon(
  client: ReturnType<typeof createGooglePlayClient>,
  editId: string,
  error: unknown,
): Promise<never> {
  const message = error instanceof Error ? error.message : String(error);
  try {
    await client.deleteEdit(editId);
  } catch (deleteError) {
    const deleteMessage = deleteError instanceof Error ? deleteError.message : String(deleteError);
    throw new Error(
      `${message}\nNothing was committed, so Google Play is unchanged; the open edit could not be deleted (${deleteMessage}) and will expire.`,
      { cause: deleteError },
    );
  }
  throw new Error(`${message}\nThe edit was abandoned; nothing changed on Google Play.`, { cause: error });
}

/**
 * `screenshots upload --store google`: renders the Play slots through the ordinary bundle export, then
 * replaces each touched slot inside one edit and commits it once.
 */
export async function runUploadCommand(
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
  dependencies: UploadCommandDependencies = {},
): Promise<string> {
  const env = dependencies.env ?? process.env;
  refuseAgentUpload(env);
  if (flags.store !== "google") {
    throw new Error(flags.store ? `Unsupported store "${flags.store}"; use --store google, --store apple or --store microsoft` : "upload requires --store google, --store apple or --store microsoft");
  }
  rejectOtherStoreFlags(flags);
  const projectPath = resolveProjectPath(flags);
  const storeSpecsPath = flags["store-specs"] ? resolve(flags["store-specs"]) : defaultStoreSpecsPath;
  const { project, revision } = await loadProjectSnapshot(projectPath);
  const packageName = project.publishing?.google?.packageName;
  if (!packageName) {
    throw new Error("This project has no Google Play package name; set it with: screenshots publishing set --google-package <name>");
  }
  const layoutId = resolveLayoutReference(project, flags.layout).id;
  const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
  const draft = googlePlayUploadPlan(buildBundleEntries(project, layoutId, specs, { platform: "android" }));
  if (draft.entries.length === 0) throw new Error("No selected screen has a Google Play screenshot slot");
  validateBundleArtboards(draft.entries, specs);
  validateBundleFragments(project, layoutId, draft.entries);
  const warn = dependencies.warn ?? console.error;
  for (const warning of bundlePreflightWarnings(draft.entries, specs)) warn(`Warning: ${warning.message}`);
  const json = flags.json === "true";
  if (flags["dry-run"] === "true") {
    return formatReport({ store: "google", packageName, layoutId, dryRun: true, committed: false, plan: draft }, json);
  }

  const explicitPath = flags["service-account"] ?? env[GOOGLE_PLAY_SERVICE_ACCOUNT_ENV];
  const { savedKeys } = dependencies;
  const savedPath = !explicitPath && savedKeys ? await savedKeys.store.googleServiceAccountPath() : undefined;
  const confirm = savedKeys && savedPath
    ? requireConfirmation(savedKeys, `--service-account or ${GOOGLE_PLAY_SERVICE_ACCOUNT_ENV}`)
    : undefined;
  const accountPath = explicitPath || savedPath;
  if (!accountPath) {
    const saved = savedKeys ? `, or save the key with screenshots store-key save (no usable key in ${savedKeys.store.directory})` : "";
    throw new Error(`Set ${GOOGLE_PLAY_SERVICE_ACCOUNT_ENV} to the service account JSON key path, or pass --service-account <path>${saved}`);
  }
  const account = await readGooglePlayServiceAccount(resolve(accountPath));
  const fetchImpl = dependencies.fetch ?? fetch;
  const endpoints = dependencies.endpoints ?? GOOGLE_PLAY_ENDPOINTS;
  const timeoutMs = dependencies.requestTimeoutMs;
  // Exchanged before rendering so a revoked key fails fast; the token stays valid for an hour.
  const token = await googlePlayAccessToken(account, { tokenUrl: endpoints.tokenUrl, fetch: fetchImpl, timeoutMs });

  await dependencies.prepareRender?.();
  const renderRoot = await mkdtemp(join(tmpdir(), "screenshots-upload-"));
  try {
    let rendered: BundleEntry[] = [];
    await runExportCommand({ project: projectPath, layout: layoutId, platform: "android", out: renderRoot }, storeSpecsPath, {
      ...dependencies,
      log: () => undefined,
      layoutBundleEntries: (entries) => {
        rendered = entries;
        return googlePlayUploadPlan(entries).entries;
      },
    }, { expectedRevision: revision });
    const local = googlePlayUploadPlan(rendered);
    const pngs = new Map<string, Buffer>();
    for (const entry of local.entries) {
      pngs.set(entry.relativePath, await readFile(join(renderRoot, entry.relativePath)));
    }

    if (confirm && !(await confirm(planLines({ packageName, layoutId, plan: local }).join("\n")))) {
      throw new Error("Upload cancelled; nothing was changed on Google Play.");
    }

    const client = createGooglePlayClient({ apiRoot: endpoints.apiRoot, packageName, token, fetch: fetchImpl, timeoutMs });
    const editId = await client.insertEdit();
    let plan: GooglePlayUploadPlan;
    try {
      const locales = await client.listListingLanguages(editId);
      const unlisted = local.locales.filter(({ locale }) => !locales.includes(locale)).map(({ locale }) => locale);
      if (unlisted.length > 0) {
        throw new Error(`Google Play has no store listing for ${unlisted.join(", ")}; add the language in Play Console first`);
      }
      const images = new Map<string, RemoteImage[]>();
      for (const locale of local.locales) {
        for (const { imageType } of locale.slots) {
          images.set(googlePlaySlotKey(locale.locale, imageType), await client.listImages(editId, locale.locale, imageType));
        }
      }
      plan = googlePlayUploadPlan(rendered, { locales, images });
      for (const locale of plan.locales) {
        for (const slot of locale.slots) {
          await client.deleteAllImages(editId, locale.locale, slot.imageType);
          for (const image of slot.upload) {
            await client.uploadImage(editId, locale.locale, slot.imageType, pngs.get(image.relativePath)!);
          }
        }
      }
    } catch (error) {
      return await abandon(client, editId, error);
    }
    try {
      await client.commitEdit(editId, flags["changes-not-sent-for-review"] === "true");
    } catch (error) {
      if (error instanceof GooglePlayRequestError && !error.responded) {
        throw new Error(`${error.message}\nThe commit outcome is unknown; check Play Console before uploading again.`, { cause: error });
      }
      return await abandon(client, editId, error);
    }
    return formatReport({ store: "google", packageName, layoutId, dryRun: false, committed: true, plan }, json);
  } finally {
    await rm(renderRoot, { recursive: true, force: true });
  }
}
