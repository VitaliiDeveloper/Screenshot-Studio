// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { ExportCommandDependencies } from "./export-command.js";
import type { MicrosoftStoreSubmission } from "./microsoft-store-client.js";
import {
  runMicrosoftStoreUploadCommand,
  type MicrosoftStoreUploadDependencies,
} from "./microsoft-store-upload-command.js";

export const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
export const STORE_ID = "9NBLGGH4R315";
export const TENANT = "11111111-2222-4333-8444-555555555555";
export const CLIENT = "66666666-7777-4888-9999-000000000000";
const SECRET = "fake~client.secret-value_123";
const ACCESS_TOKEN = "fake-msstore-access-token";
const SIGNATURE = "FAKESASSIGNATURE";
const APP = `/v1.0/my/applications/${STORE_ID}`;

export interface MockStore {
  origin: string;
  calls: string[];
  pending: string | null;
  lastPublished: string | null;
  listings: string[];
  /** Responses of successive status reads after the commit. */
  statuses: Array<{ status: string; statusDetails?: unknown }>;
  fail: Array<{ method: string; path: string; status?: number; body?: unknown }>;
  /** A request whose path ends with this never gets a response. */
  stall: string | undefined;
  /** Listings of the created submission when they differ from the published one. */
  createdListings: string[] | null;
  updates: MicrosoftStoreSubmission[];
  blocks: Map<string, Buffer>;
  blob: Buffer | null;
  blobHeaders: Array<Record<string, string | string[] | undefined>>;
  tokenForms: Array<Record<string, string>>;
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => done(Buffer.concat(chunks)));
  });
}

/** A fresh Partner Center state: one published submission with an `en-us` and a `de-de` listing. */
function initialStore(): MockStore {
  return {
    origin: "",
    calls: [],
    pending: null,
    lastPublished: "pub-1",
    listings: ["en-us", "de-de"],
    statuses: [{ status: "CommitStarted" }, { status: "PreProcessing" }],
    fail: [],
    stall: undefined,
    createdListings: null,
    updates: [],
    blocks: new Map(),
    blob: null,
    blobHeaders: [],
    tokenForms: [],
  };
}

export const run = (flags: Record<string, string>, deps: MicrosoftStoreUploadDependencies) =>
  runMicrosoftStoreUploadCommand({ store: "microsoft", ...flags }, storeSpecsPath, deps);

/**
 * Runs each test against a fresh mock of Azure AD, Partner Center and Azure Storage, and removes every
 * fixture folder afterwards. `store` is one object for the whole file, reset before each test, so a
 * test can read and rearrange it directly.
 */
export function setupMicrosoftStoreMock() {
  const store = initialStore();
  let roots: string[] = [];
  let server: Server;

  function submission(id: string): MicrosoftStoreSubmission {
    const listing = (title: string) => ({
      baseListing: {
        title,
        description: `${title} description`,
        features: ["Fast"],
        images: [
          { fileName: "old-1.png", fileStatus: "Uploaded", id: `${title}-shot-1`, imageType: "Screenshot", description: "Main page" },
          { fileName: "old-2.png", fileStatus: "Uploaded", id: `${title}-shot-2`, imageType: "Screenshot" },
          { fileName: "logo.png", fileStatus: "Uploaded", id: `${title}-logo`, imageType: "StoreLogoSquare" },
        ],
      },
      platformOverrides: {},
    });
    return {
      id,
      applicationCategory: "Productivity",
      pricing: { trialPeriod: "NoFreeTrial", marketSpecificPricings: {}, sales: [], priceId: "Free" },
      visibility: "Public",
      targetPublishMode: "Manual",
      listings: Object.fromEntries(store.listings.map((key) => [key, listing(key)])),
      applicationPackages: [{ fileName: "app.msixupload", fileStatus: "Uploaded", id: "pkg-1", minimumDirectXVersion: "None", minimumSystemRam: "None" }],
      status: id === "pub-1" ? "Published" : "PendingCommit",
      statusDetails: { errors: [], warnings: [], certificationReports: [] },
      ...(id === "pub-1" ? {} : { fileUploadUrl: `${store.origin}/blob/ingestion/abc?sv=2014-02-14&sr=b&sig=${SIGNATURE}&sp=rwl` }),
    };
  }

  beforeEach(async () => {
    Object.assign(store, initialStore());
    server = createServer(async (request, response) => {
      const body = await readBody(request);
      const url = new URL(request.url!, "http://mock");
      const path = url.pathname;
      const reply = (status: number, payload?: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(payload === undefined ? "" : JSON.stringify(payload));
      };
      if (path === `/aad/${TENANT}/oauth2/token`) {
        const form = Object.fromEntries(new URLSearchParams(body.toString()));
        store.tokenForms.push(form);
        store.calls.push("token");
        if (form.client_secret !== SECRET || form.client_id !== CLIENT || form.grant_type !== "client_credentials"
          || form.resource !== "https://manage.devcenter.microsoft.com") {
          return reply(401, { error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided." });
        }
        return reply(200, { token_type: "Bearer", expires_in: "3599", access_token: ACCESS_TOKEN });
      }
      if (path.startsWith("/blob/")) {
        store.blobHeaders.push(request.headers);
        const comp = url.searchParams.get("comp");
        store.calls.push(`PUT blob ${comp}`);
        if (url.searchParams.get("sig") !== SIGNATURE) return reply(403);
        if (store.fail.some((fail) => fail.path === `blob ${comp}`)) {
          response.writeHead(500, { "content-type": "application/xml" });
          return response.end("<?xml version=\"1.0\"?><Error><Code>InternalError</Code><Message>Server busy</Message></Error>");
        }
        if (comp === "block") store.blocks.set(url.searchParams.get("blockid")!, body);
        if (comp === "blocklist") {
          const ids = [...body.toString().matchAll(/<Latest>([^<]+)<\/Latest>/g)].map((match) => match[1]!);
          store.blob = Buffer.concat(ids.map((id) => store.blocks.get(id)!));
        }
        return reply(201);
      }
      if (request.headers.authorization !== `Bearer ${ACCESS_TOKEN}`) return reply(401, { code: "Unauthorized", message: "Missing token" });
      const call = `${request.method} ${path.replace(APP, "") || "/"}`;
      store.calls.push(call);
      if (store.stall && path.endsWith(store.stall)) return;
      const failure = store.fail.find((fail) => fail.method === request.method && path.endsWith(fail.path));
      if (failure) return reply(failure.status ?? 500, failure.body ?? { code: "ServiceError", message: "Backend error" });
      if (request.method === "GET" && path === APP) {
        return reply(200, {
          id: STORE_ID,
          primaryName: "Launch",
          ...(store.lastPublished ? { lastPublishedApplicationSubmission: { id: store.lastPublished, resourceLocation: `applications/${STORE_ID}/submissions/${store.lastPublished}` } } : {}),
          ...(store.pending ? { pendingApplicationSubmission: { id: store.pending, resourceLocation: `applications/${STORE_ID}/submissions/${store.pending}` } } : {}),
        });
      }
      if (request.method === "GET" && path === `${APP}/submissions/pub-1`) return reply(200, submission("pub-1"));
      if (request.method === "POST" && path === `${APP}/submissions`) {
        const created = submission("sub-2");
        if (store.createdListings) created.listings = Object.fromEntries(store.createdListings.map((key) => [key, { baseListing: { images: [] } }]));
        return reply(200, created);
      }
      if (request.method === "PUT" && path === `${APP}/submissions/sub-2`) {
        const update = JSON.parse(body.toString()) as MicrosoftStoreSubmission;
        store.updates.push(update);
        return reply(200, update);
      }
      if (request.method === "POST" && path === `${APP}/submissions/sub-2/commit`) return reply(200, { status: "CommitStarted" });
      if (request.method === "GET" && path === `${APP}/submissions/sub-2/status`) {
        return reply(200, store.statuses.length > 1 ? store.statuses.shift() : store.statuses[0]);
      }
      if (request.method === "DELETE" && path === `${APP}/submissions/sub-2`) return reply(200);
      return reply(404, { code: "ResourceNotFound", message: `No mock for ${request.method} ${path}` });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    store.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
    roots = [];
  });

  async function fixture(publishing: unknown = { microsoft: { storeId: STORE_ID } }) {
    const root = await mkdtemp(join(tmpdir(), "msstore-upload-"));
    roots.push(root);
    const projectPath = join(root, "app-store-screenshots.json");
    const project = JSON.parse(await readFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), "utf8"));
    const android = project.layouts[0].screens.find((screen: { platform: string }) => screen.platform === "android");
    const desktop = (id: string, name: string) => ({
      ...structuredClone(android), id, name, platform: "windows", device: "desktop", artboard: { width: 3840, height: 2160 }, elements: [],
    });
    project.layouts[0].screens.push(desktop("win-one", "Windows one"), desktop("win-two", "Windows two"));
    if (publishing) project.publishing = publishing;
    await writeFile(projectPath, `${JSON.stringify(project, null, 2)}\n`);
    const credentialsPath = join(root, "msstore.json");
    await writeFile(credentialsPath, JSON.stringify({ tenantId: TENANT, clientId: CLIENT, clientSecret: SECRET }));
    return { root, projectPath, credentialsPath, locale: android.locale as string };
  }

  function dependencies(env: NodeJS.ProcessEnv = {}) {
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>(async ({ outDir, entries }) => {
      for (const [index, entry] of entries.entries()) {
        await mkdir(dirname(join(outDir, entry.relativePath)), { recursive: true });
        await writeFile(join(outDir, entry.relativePath), Buffer.from(`png-${index}`));
      }
      return join(outDir, "bundle.zip");
    });
    let clock = 0;
    return {
      env,
      fetch,
      endpoints: {
        apiRoot: store.origin,
        authorityRoot: `${store.origin}/aad`,
        isUploadUrl: (url: URL) => url.origin === store.origin,
      },
      startWebServer: vi.fn(async () => ({ url: "http://localhost:4000", exited: new Promise<Error>(() => undefined), stop: vi.fn(async () => undefined) })) as never,
      createRenderBrowserSession: vi.fn(async () => ({ close: vi.fn(async () => undefined) })) as never,
      exportBundle,
      warn: vi.fn<(message: string) => void>(),
      now: () => clock,
      sleep: vi.fn(async (ms: number) => { clock += ms; }),
    } satisfies MicrosoftStoreUploadDependencies;
  }

  function expectNoSecrets(text: string) {
    expect(text).not.toContain(ACCESS_TOKEN);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(SIGNATURE);
    expect(text).not.toContain(store.origin);
  }

  return { store, submission, fixture, dependencies, expectNoSecrets };
}
