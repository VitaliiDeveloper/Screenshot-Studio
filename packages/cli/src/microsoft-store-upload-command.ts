// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import JSZip from "jszip";
import {
  buildBundleEntries,
  bundlePreflightWarnings,
  parseStoreSpecs,
  validateBundleArtboards,
  validateBundleFragments,
  type BundleEntry,
} from "@screenshot-studio/core/export";
import { resolveLayoutReference } from "@screenshot-studio/core/model";
import { runExportCommand } from "./export-command.js";
import {
  createMicrosoftStoreClient,
  createMicrosoftStoreTokenSource,
  MICROSOFT_STORE_ENDPOINTS,
  MicrosoftStoreRequestError,
  readMicrosoftStoreCredentials,
  type MicrosoftStoreClient,
  type MicrosoftStoreEndpoints,
  type MicrosoftStoreImage,
  type MicrosoftStoreSubmission,
} from "./microsoft-store-client.js";
import { loadProjectSnapshot, resolveProjectPath } from "./project-io.js";
import { requireConfirmation } from "./saved-store-keys.js";
import { MICROSOFT_STORE_CREDENTIALS_ENV } from "./store-credential-env.js";
import {
  microsoftStoreArchiveName,
  microsoftStoreSlotKey,
  microsoftStoreUploadPlan,
  type MicrosoftStoreScreenshotType,
  type MicrosoftStoreUploadPlan,
  type RemoteImage,
} from "./store-upload-plan.js";
import { refuseAgentUpload, rejectOtherStoreFlags, type UploadCommandDependencies } from "./upload-command.js";

export { MICROSOFT_STORE_CREDENTIALS_ENV };

/** Partner Center rejects a screenshot file larger than 50 MB. */
export const MICROSOFT_STORE_MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_COMMIT_TIMEOUT_MS = 10 * 60_000;
/** Submission states in which the commit has not finished yet. */
const COMMITTING = new Set(["CommitStarted", "PendingCommit"]);

export interface MicrosoftStoreUploadDependencies extends Omit<UploadCommandDependencies, "endpoints"> {
  endpoints?: MicrosoftStoreEndpoints;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  /** How long a committed submission may stay in `CommitStarted` before the outcome is reported unknown. */
  commitTimeoutMs?: number;
}

interface MicrosoftStoreReport {
  storeId: string;
  layoutId: string;
  dryRun: boolean;
  committed: boolean;
  plan: MicrosoftStoreUploadPlan;
  submission?: { id: string; status: string; targetPublishMode: string | null };
}

const STORE = "the Microsoft Store";

function planLines({ storeId, layoutId, plan, submission }: Omit<MicrosoftStoreReport, "dryRun" | "committed">): string[] {
  const lines = [`Microsoft Store ${storeId} (layout ${layoutId})`];
  for (const locale of plan.locales) {
    const name = locale.listing ?? locale.projectLocale;
    for (const { imageType, upload, replace } of locale.slots) {
      const replaced = replace === null ? "replaces every current image" : `replaces ${replace.length} current`;
      lines.push(`${name} ${imageType}: upload ${upload.map(({ screenId }) => screenId).join(", ")} (${replaced})`);
    }
  }
  lines.push(plan.untouchedListings === null
    ? "Locales are matched to the store listings at upload time; other listings are untouched"
    : `Untouched listings: ${plan.untouchedListings.join(", ") || "(none)"}`);
  const skipped = new Map<string, number>();
  for (const { entry: { screen, target }, reason } of plan.skipped) {
    const key = `${screen.platform}/${screen.device} ${target.id}: ${reason}`;
    skipped.set(key, (skipped.get(key) ?? 0) + 1);
  }
  for (const [key, count] of skipped) lines.push(`Skipped ${count}, ${key}`);
  if (submission?.targetPublishMode) {
    lines.push(`After certification the submission is published per its publish mode: ${submission.targetPublishMode}`);
  }
  return lines;
}

function formatReport(report: MicrosoftStoreReport, json: boolean): string {
  const { plan } = report;
  if (json) {
    return JSON.stringify({
      store: "microsoft",
      storeId: report.storeId,
      layoutId: report.layoutId,
      dryRun: report.dryRun,
      committed: report.committed,
      ...(report.submission ? { submission: report.submission } : {}),
      locales: plan.locales.map((locale) => ({
        listing: locale.listing,
        projectLocale: locale.projectLocale,
        slots: locale.slots.map(({ imageType, upload, replace }) => ({
          imageType,
          upload: upload.map(({ screenId, screenName, sizeId }) => ({ screenId, screenName, sizeId })),
          replace,
        })),
      })),
      untouchedListings: plan.untouchedListings,
      skipped: plan.skipped.map(({ entry: { screen, target }, reason }) => ({
        screenId: screen.id, platform: screen.platform, device: screen.device, sizeId: target.id, reason,
      })),
    }, null, 2);
  }
  const lines = planLines(report);
  if (report.dryRun) {
    lines.push("Dry run: Partner Center was not contacted");
  } else if (report.submission) {
    const uploaded = plan.entries.length;
    lines.push(`Committed submission ${report.submission.id} with ${uploaded} screenshot${uploaded === 1 ? "" : "s"}; Partner Center status: ${report.submission.status}`);
  }
  return lines.join("\n");
}

function listingKeys(submission: MicrosoftStoreSubmission): string[] {
  return Object.keys(submission.listings ?? {});
}

/** Current images of each touched slot, keyed like the plan; ids only, as the report prints them. */
function remoteImages(submission: MicrosoftStoreSubmission): Map<string, RemoteImage[]> {
  const images = new Map<string, RemoteImage[]>();
  for (const [listing, value] of Object.entries(submission.listings ?? {})) {
    for (const image of value.baseListing?.images ?? []) {
      if (image.fileStatus === "PendingDelete" || typeof image.imageType !== "string") continue;
      const key = microsoftStoreSlotKey(listing, image.imageType as MicrosoftStoreScreenshotType);
      images.set(key, [...images.get(key) ?? [], { id: typeof image.id === "string" ? image.id : "" }]);
    }
  }
  return images;
}

/**
 * The submission with each touched slot replaced: its current images marked `PendingDelete` (Partner
 * Center removes them on commit) and the new screenshots appended as `PendingUpload` in plan order.
 * Every other field, listing, and image is sent back exactly as the API returned it.
 */
export function replaceSubmissionScreenshots(submission: MicrosoftStoreSubmission, plan: MicrosoftStoreUploadPlan): MicrosoftStoreSubmission {
  const next = structuredClone(submission);
  for (const locale of plan.locales) {
    const listing = next.listings?.[locale.listing ?? ""];
    if (!listing) throw new Error(`Microsoft Store submission has no listing ${locale.listing ?? locale.projectLocale}`);
    const baseListing = listing.baseListing ?? (listing.baseListing = {});
    const touched = new Set<string>(locale.slots.map(({ imageType }) => imageType));
    const images: MicrosoftStoreImage[] = (baseListing.images ?? []).flatMap((image) => {
      if (typeof image.imageType !== "string" || !touched.has(image.imageType)) return [image];
      // An image that was never uploaded has nothing to delete.
      if (image.fileStatus === "PendingUpload") return [];
      return [{ ...image, fileStatus: "PendingDelete" }];
    });
    for (const slot of locale.slots) {
      for (const image of slot.upload) {
        images.push({ fileName: microsoftStoreArchiveName(image), fileStatus: "PendingUpload", imageType: slot.imageType });
      }
    }
    baseListing.images = images;
  }
  return next;
}

/** Deletes the in-progress submission and rethrows; an uncommitted submission never changes the live listing. */
async function abandon(client: MicrosoftStoreClient, submissionId: string, error: unknown): Promise<never> {
  const message = error instanceof Error ? error.message : String(error);
  try {
    await client.deleteSubmission(submissionId);
  } catch (deleteError) {
    const deleteMessage = deleteError instanceof Error ? deleteError.message : String(deleteError);
    throw new Error(
      `${message}\nThe live listing is unchanged, but the in-progress submission ${submissionId} could not be deleted (${deleteMessage}); delete it in Partner Center before uploading again.`,
      { cause: deleteError },
    );
  }
  throw new Error(`${message}\nThe submission was deleted; nothing changed on ${STORE}.`, { cause: error });
}

function unknownOutcome(error: unknown, submissionId: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(
    `${message}\nThe commit outcome of submission ${submissionId} is unknown; check Partner Center before uploading again.`,
    { cause: error },
  );
}

/**
 * `screenshots upload --store microsoft`: renders the Windows slots through the ordinary bundle export,
 * then creates one Partner Center submission (a copy of the last published one), replaces each touched
 * listing slot in it, uploads the screenshots as one ZIP archive, and commits it once. Any failure
 * before the commit deletes the submission, so the live listing never changes part-way.
 */
export async function runMicrosoftStoreUploadCommand(
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
  dependencies: MicrosoftStoreUploadDependencies = {},
): Promise<string> {
  const env = dependencies.env ?? process.env;
  refuseAgentUpload(env);
  rejectOtherStoreFlags(flags);
  const projectPath = resolveProjectPath(flags);
  const storeSpecsPath = flags["store-specs"] ? resolve(flags["store-specs"]) : defaultStoreSpecsPath;
  const { project, revision } = await loadProjectSnapshot(projectPath);
  const storeId = project.publishing?.microsoft?.storeId;
  if (!storeId) {
    throw new Error("This project has no Microsoft Store ID; set it with: screenshots publishing set --microsoft-store-id <id>");
  }
  const layoutId = resolveLayoutReference(project, flags.layout).id;
  const specs = parseStoreSpecs(JSON.parse(await readFile(storeSpecsPath, "utf8")));
  const bundle = buildBundleEntries(project, layoutId, specs, { platform: "windows" });
  const draft = microsoftStoreUploadPlan(bundle, specs);
  if (draft.entries.length === 0) throw new Error("No selected screen has a Microsoft Store screenshot slot");
  validateBundleArtboards(draft.entries, specs);
  validateBundleFragments(project, layoutId, draft.entries);
  const warn = dependencies.warn ?? console.error;
  for (const warning of bundlePreflightWarnings(draft.entries, specs)) warn(`Warning: ${warning.message}`);
  const json = flags.json === "true";
  if (flags["dry-run"] === "true") {
    return formatReport({ storeId, layoutId, dryRun: true, committed: false, plan: draft }, json);
  }

  const explicitPath = flags.credentials ?? env[MICROSOFT_STORE_CREDENTIALS_ENV];
  const { savedKeys } = dependencies;
  const savedPath = !explicitPath && savedKeys ? await savedKeys.store.microsoftCredentialsPath() : undefined;
  const confirm = savedKeys && savedPath
    ? requireConfirmation(savedKeys, `--credentials or ${MICROSOFT_STORE_CREDENTIALS_ENV}`)
    : undefined;
  const credentialsPath = explicitPath || savedPath;
  if (!credentialsPath) {
    const saved = savedKeys ? `, or save the key with screenshots store-key save --store microsoft (no usable key in ${savedKeys.store.directory})` : "";
    throw new Error(`Set ${MICROSOFT_STORE_CREDENTIALS_ENV} to the Microsoft Store credentials JSON path, or pass --credentials <path>${saved}`);
  }
  const credentials = await readMicrosoftStoreCredentials(resolve(credentialsPath));
  const fetchImpl = dependencies.fetch ?? fetch;
  const endpoints = dependencies.endpoints ?? MICROSOFT_STORE_ENDPOINTS;
  const timeoutMs = dependencies.requestTimeoutMs;
  const now = dependencies.now ?? Date.now;
  const tokens = createMicrosoftStoreTokenSource(credentials, { authorityRoot: endpoints.authorityRoot, fetch: fetchImpl, now, timeoutMs });
  const client = createMicrosoftStoreClient({
    apiRoot: endpoints.apiRoot, storeId, tokens, fetch: fetchImpl, isUploadUrl: endpoints.isUploadUrl, timeoutMs,
  });

  // Read before rendering: the first call proves the key works, and an open submission or a missing
  // listing stops the upload before anything is rendered or changed.
  const application = await client.getApplication();
  const pending = application.pendingApplicationSubmission?.id;
  if (pending) {
    throw new Error(
      `Microsoft Store app ${storeId} already has an in-progress submission (${pending}); commit or delete it in Partner Center, then upload again.\nNothing was changed on ${STORE}.`,
    );
  }
  const publishedId = application.lastPublishedApplicationSubmission?.id;
  if (!publishedId) {
    throw new Error(
      `Microsoft Store app ${storeId} has no published submission; the submission API copies the last published one, so publish the first submission in Partner Center.\nNothing was changed on ${STORE}.`,
    );
  }
  const published = await client.getSubmission(publishedId);
  const preview = microsoftStoreUploadPlan(bundle, specs, { listings: listingKeys(published), images: remoteImages(published) });
  const previewSubmission = { id: publishedId, status: "Published", targetPublishMode: published.targetPublishMode ?? null };

  await dependencies.prepareRender?.();
  const renderRoot = await mkdtemp(join(tmpdir(), "screenshots-upload-"));
  try {
    let rendered: BundleEntry[] = [];
    await runExportCommand({ project: projectPath, layout: layoutId, platform: "windows", out: renderRoot }, storeSpecsPath, {
      ...dependencies,
      log: () => undefined,
      layoutBundleEntries: (entries) => {
        rendered = entries;
        return microsoftStoreUploadPlan(entries, specs, { listings: listingKeys(published), images: remoteImages(published) }).entries;
      },
    }, { expectedRevision: revision });
    const local = microsoftStoreUploadPlan(rendered, specs, { listings: listingKeys(published), images: remoteImages(published) });
    const archive = new JSZip();
    for (const locale of local.locales) {
      for (const slot of locale.slots) {
        for (const image of slot.upload) {
          const png = await readFile(join(renderRoot, image.relativePath));
          if (png.length > MICROSOFT_STORE_MAX_IMAGE_BYTES) {
            throw new Error(`${image.screenId} (${locale.listing} ${slot.imageType}) renders to ${png.length} bytes; the Microsoft Store accepts at most 50 MB per screenshot`);
          }
          // PNG is already compressed; storing keeps the archive build fast.
          archive.file(microsoftStoreArchiveName(image), png, { compression: "STORE", date: new Date(0) });
        }
      }
    }
    const zipBytes = await archive.generateAsync({ type: "uint8array" });

    if (confirm && !(await confirm(planLines({ storeId, layoutId, plan: preview, submission: previewSubmission }).join("\n")))) {
      throw new Error(`Upload cancelled; nothing was changed on ${STORE}.`);
    }

    const created = await client.createSubmission();
    let plan: MicrosoftStoreUploadPlan;
    let targetPublishMode: string | null;
    try {
      if (!created.fileUploadUrl) throw new Error("Microsoft Store create submission returned no file upload URL");
      plan = microsoftStoreUploadPlan(rendered, specs, { listings: listingKeys(created), images: remoteImages(created) });
      // The archive was named from the published submission's listings; the copy must name the same files.
      const archived = local.entries.map(({ relativePath }) => relativePath).join("\n");
      if (plan.entries.map(({ relativePath }) => relativePath).join("\n") !== archived) {
        throw new Error("The new submission's listings differ from the published submission's; review the listings in Partner Center");
      }
      targetPublishMode = created.targetPublishMode ?? null;
      await client.updateSubmission(created.id, replaceSubmissionScreenshots(created, plan));
      await client.uploadArchive(created.fileUploadUrl, zipBytes);
    } catch (error) {
      return await abandon(client, created.id, error);
    }

    let status: string;
    try {
      status = await client.commitSubmission(created.id);
    } catch (error) {
      if (error instanceof MicrosoftStoreRequestError && !error.responded) throw unknownOutcome(error, created.id);
      return await abandon(client, created.id, error);
    }
    const sleep = dependencies.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
    const pollInterval = dependencies.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const deadline = now() + (dependencies.commitTimeoutMs ?? DEFAULT_COMMIT_TIMEOUT_MS);
    let errors: Array<{ code: string; details: string }> = [];
    // Commit is asynchronous: CommitStarted turns into PreProcessing once Partner Center accepts the
    // submission, or into CommitFailed with the reasons in statusDetails.
    while (COMMITTING.has(status)) {
      if (now() >= deadline) {
        throw unknownOutcome(new Error(`Microsoft Store submission ${created.id} is still ${status}`), created.id);
      }
      await sleep(pollInterval);
      try {
        ({ status, errors } = await client.getSubmissionStatus(created.id));
      } catch (error) {
        throw unknownOutcome(error, created.id);
      }
    }
    if (status === "CommitFailed") {
      if (errors.length === 0) {
        // The commit response carries the status only; the reasons come with the status resource.
        errors = await client.getSubmissionStatus(created.id).then(({ errors: found }) => found, () => []);
      }
      const details = errors.map(({ code, details: text }) => (text ? `${code}: ${text}` : code)).join("; ");
      return await abandon(client, created.id, new Error(`Microsoft Store rejected submission ${created.id}${details ? `: ${details}` : ""}`));
    }
    if (status.endsWith("Failed") || status === "Canceled") {
      throw new Error(`Microsoft Store submission ${created.id} was committed and is now ${status}; review it in Partner Center.`);
    }
    return formatReport({
      storeId,
      layoutId,
      dryRun: false,
      committed: true,
      plan,
      submission: { id: created.id, status, targetPublishMode },
    }, json);
  } finally {
    await rm(renderRoot, { recursive: true, force: true });
  }
}
