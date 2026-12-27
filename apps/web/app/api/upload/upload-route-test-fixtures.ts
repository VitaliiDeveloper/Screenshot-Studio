// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach, vi } from "vitest";
import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { exportBundle as exportBundleType } from "@screenshot-studio/cli/export";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { ExportProgressRegistry } from "@web/lib/export-progress.server.js";
import {
  PROJECT_SESSION_COOKIE,
  type LocalProjectSession,
  type projectSessionRegistry,
} from "@web/lib/session/project-session.server.js";
import { createStoreCredentialStore, type StoreCredentialStore } from "@web/lib/store-credentials.server.js";
import { testGoogleServiceAccount } from "@web/lib/store-credentials-test-support.js";
import { UploadPlanRegistry } from "@web/lib/store-upload.server.js";
import { handleUploadPlanPost, handleUploadPost, type UploadRouteDependencies } from "./handler.js";

const publishingFixture = fileURLToPath(new URL("../../../../../fixtures/publishing", import.meta.url));
export const appleExample = fileURLToPath(new URL("../../../../../examples/connected-launch", import.meta.url));
export const operationId = `export_${"a".repeat(32)}`;

export const request = (body: unknown) => new Request("http://localhost:3000/api/upload", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

interface UploadRouteContext {
  root: string;
  /** The fixtures/publishing project, copied for this test. */
  session: LocalProjectSession;
  /** Holds a Google Play service account, `serviceAccount`. */
  credentials: StoreCredentialStore;
  serviceAccount: string;
  plans: UploadPlanRegistry;
  progressRegistry: ExportProgressRegistry;
}

/**
 * Gives each test its own project copy, key store and registries, and removes them afterwards.
 * `context` always holds the running test's; `postPlan` and `postUpload` call the route handlers
 * with them.
 */
export function setupUploadRouteContext() {
  const context = {} as UploadRouteContext;

  beforeEach(async () => {
    const root = await makeTempRoot("upload-route-");
    await cp(publishingFixture, join(root, "project"), { recursive: true });
    const credentials = createStoreCredentialStore(join(root, "data"));
    const serviceAccount = testGoogleServiceAccount();
    await credentials.setGoogle(serviceAccount);
    Object.assign(context, {
      root,
      session: { projectId: "project-1", projectPath: join(root, "project", "app-store-screenshots.json") } as LocalProjectSession,
      credentials,
      serviceAccount,
      plans: new UploadPlanRegistry(),
      progressRegistry: new ExportProgressRegistry(),
    } satisfies UploadRouteContext);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await removeTempRoots();
  });

  const postPlan = (session: LocalProjectSession, body: unknown, dependencies: UploadRouteDependencies = {}) =>
    handleUploadPlanPost(session, request(body), { credentials: context.credentials, plans: context.plans, ...dependencies });

  const postUpload = (session: LocalProjectSession, body: unknown, revision: string, dependencies: UploadRouteDependencies = {}) =>
    handleUploadPost(session, request(body), revision, {
      credentials: context.credentials,
      plans: context.plans,
      progressRegistry: context.progressRegistry,
      env: {} as NodeJS.ProcessEnv,
      ...dependencies,
    });

  return { context, postPlan, postUpload };
}

/** A bundle export that writes `png-<index>` at each entry's path instead of rendering. */
export const writingExportBundle = () => vi.fn<typeof exportBundleType>(async ({ outDir, entries }) => {
  for (const [index, entry] of entries.entries()) {
    await mkdir(dirname(join(outDir, entry.relativePath)), { recursive: true });
    await writeFile(join(outDir, entry.relativePath), `png-${index}`);
  }
  return join(outDir, "bundle.zip");
});

type OpenedProject = Awaited<ReturnType<typeof projectSessionRegistry.openLocal>>;

/** Headers of a same-origin editor request for an opened project. */
export function editorRequestHeaders(opened: OpenedProject) {
  return {
    host: "localhost:3000",
    "content-type": "application/json",
    cookie: `${PROJECT_SESSION_COOKIE}=${encodeURIComponent(opened.descriptor.sessionId)}`,
    "x-project-id": opened.projectId,
  };
}
