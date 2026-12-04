// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExportCommandDependencies } from "./export-command.js";
import type { MicrosoftStoreSubmission } from "./microsoft-store-client.js";
import {
  replaceSubmissionScreenshots,
  runMicrosoftStoreUploadCommand,
  type MicrosoftStoreUploadDependencies,
} from "./microsoft-store-upload-command.js";
import { createStoreCredentialStore } from "./store-credentials.js";
import { rejectOtherStoreFlags, runUploadCommand } from "./upload-command.js";

const storeSpecsPath = fileURLToPath(new URL("../../../store-specs.json", import.meta.url));
const STORE_ID = "9NBLGGH4R315";
const TENANT = "11111111-2222-4333-8444-555555555555";
const CLIENT = "66666666-7777-4888-9999-000000000000";
const SECRET = "fake~client.secret-value_123";
const ACCESS_TOKEN = "fake-msstore-access-token";
const SIGNATURE = "FAKESASSIGNATURE";
const APP = `/v1.0/my/applications/${STORE_ID}`;

interface MockStore {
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

let roots: string[] = [];
let server: Server;
let store: MockStore;

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => done(Buffer.concat(chunks)));
  });
}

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
  store = {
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

const run = (flags: Record<string, string>, deps: MicrosoftStoreUploadDependencies) =>
  runMicrosoftStoreUploadCommand({ store: "microsoft", ...flags }, storeSpecsPath, deps);

describe("runMicrosoftStoreUploadCommand", () => {
  it("replaces the touched slot in one committed submission, keeping everything else, without leaking credentials", async () => {
    const { projectPath, credentialsPath, locale } = await fixture();
    const deps = dependencies({ MICROSOFT_STORE_CREDENTIALS_PATH: credentialsPath });

    const output = await run({ project: projectPath, json: "true" }, deps);

    expect(store.calls).toEqual([
      "token",
      "GET /",
      "GET /submissions/pub-1",
      "POST /submissions",
      "PUT /submissions/sub-2",
      "PUT blob block",
      "PUT blob blocklist",
      "POST /submissions/sub-2/commit",
      "GET /submissions/sub-2/status",
      "GET /submissions/sub-2/status",
    ]);
    expect(store.blobHeaders.every((headers) => headers.authorization === undefined)).toBe(true);

    const [update] = store.updates;
    const expected = submission("sub-2");
    expect({ ...update, listings: undefined }).toEqual({ ...expected, listings: undefined });
    expect(update!.listings!["de-de"]).toEqual(expected.listings!["de-de"]);
    expect(update!.listings!["en-us"]!.baseListing).toEqual({
      ...expected.listings!["en-us"]!.baseListing,
      images: [
        { fileName: "old-1.png", fileStatus: "PendingDelete", id: "en-us-shot-1", imageType: "Screenshot", description: "Main page" },
        { fileName: "old-2.png", fileStatus: "PendingDelete", id: "en-us-shot-2", imageType: "Screenshot" },
        { fileName: "logo.png", fileStatus: "Uploaded", id: "en-us-logo", imageType: "StoreLogoSquare" },
        { fileName: "en-us-Screenshot-01.png", fileStatus: "PendingUpload", imageType: "Screenshot" },
        { fileName: "en-us-Screenshot-02.png", fileStatus: "PendingUpload", imageType: "Screenshot" },
      ],
    });

    const zip = await JSZip.loadAsync(store.blob!);
    expect(Object.keys(zip.files)).toEqual(["en-us-Screenshot-01.png", "en-us-Screenshot-02.png"]);
    expect(await zip.file("en-us-Screenshot-01.png")!.async("string")).toBe("png-0");
    expect(await zip.file("en-us-Screenshot-02.png")!.async("string")).toBe("png-1");

    const report = JSON.parse(output);
    expect(report).toMatchObject({
      store: "microsoft",
      storeId: STORE_ID,
      dryRun: false,
      committed: true,
      submission: { id: "sub-2", status: "PreProcessing", targetPublishMode: "Manual" },
      untouchedListings: ["de-de"],
    });
    expect(report.locales).toEqual([{
      listing: "en-us",
      projectLocale: locale,
      slots: [{
        imageType: "Screenshot",
        upload: [
          { screenId: "win-one", screenName: "Windows one", sizeId: "4k" },
          { screenId: "win-two", screenName: "Windows two", sizeId: "4k" },
        ],
        replace: [{ id: "en-us-shot-1" }, { id: "en-us-shot-2" }],
      }],
    }]);
    expect(deps.exportBundle.mock.calls[0]![0].entries.map(({ relativePath }) => relativePath))
      .toEqual(["en-us/Screenshot/01.png", "en-us/Screenshot/02.png"]);
    expectNoSecrets(output);
  });

  it("prints the plan for --dry-run without credentials, rendering or network", async () => {
    const { projectPath } = await fixture();
    const deps = dependencies();

    const output = await run({ project: projectPath, "dry-run": "true" }, deps);

    expect(output).toMatch(/^Microsoft Store 9NBLGGH4R315 \(layout default\)\nen Screenshot: upload win-one, win-two \(replaces every current image\)\n/);
    expect(output).toMatch(/Locales are matched to the store listings at upload time; other listings are untouched\n/);
    expect(output).toMatch(/Dry run: Partner Center was not contacted$/);
    expect(store.calls).toEqual([]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("refuses under the agent marker, even with --dry-run", async () => {
    const { projectPath, credentialsPath } = await fixture();
    for (const flags of [{ "dry-run": "true" }, {}] as Array<Record<string, string>>) {
      await expect(run(
        { project: projectPath, ...flags },
        dependencies({ SCREENSHOT_STUDIO_AGENT: "1", MICROSOFT_STORE_CREDENTIALS_PATH: credentialsPath }),
      )).rejects.toThrow(/human-only action and does not run in an agent session \(SCREENSHOT_STUDIO_AGENT is set\)/);
    }
    expect(store.calls).toEqual([]);
  });

  it("requires the Store ID and a credentials path, and rejects key flags of other stores", async () => {
    const missing = await fixture(null);
    await expect(run({ project: missing.projectPath, "dry-run": "true" }, dependencies()))
      .rejects.toThrow("This project has no Microsoft Store ID; set it with: screenshots publishing set --microsoft-store-id <id>");
    const { projectPath } = await fixture();
    await expect(run({ project: projectPath }, dependencies()))
      .rejects.toThrow("Set MICROSOFT_STORE_CREDENTIALS_PATH to the Microsoft Store credentials JSON path, or pass --credentials <path>");
    await expect(run({ project: projectPath, "service-account": "key.json" }, dependencies()))
      .rejects.toThrow("--service-account applies only to upload --store google");
    expect(() => rejectOtherStoreFlags({ store: "google", credentials: "c.json" })).toThrow("--credentials applies only to upload --store microsoft");
    await expect(runUploadCommand({ project: projectPath, store: "amazon" }, storeSpecsPath, { env: {} }))
      .rejects.toThrow('Unsupported store "amazon"; use --store google, --store apple or --store microsoft');
    expect(store.calls).toEqual([]);
  });

  it("stops at a rejected token request before rendering", async () => {
    const { projectPath, root } = await fixture();
    const wrong = join(root, "wrong.json");
    await writeFile(wrong, JSON.stringify({ tenantId: TENANT, clientId: CLIENT, clientSecret: "another-fake-secret" }));
    const deps = dependencies();
    const error = await run({ project: projectPath, credentials: wrong }, deps).catch((caught: Error) => caught);
    expect((error as Error).message).toBe("Azure AD token request failed: 401 AADSTS7000215: Invalid client secret provided.");
    expect((error as Error).message).not.toContain("another-fake-secret");
    expect(store.calls).toEqual(["token"]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("refuses an app with an in-progress submission or without a published one, before rendering", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.pending = "sub-open";
    const deps = dependencies();
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(
      "Microsoft Store app 9NBLGGH4R315 already has an in-progress submission (sub-open); commit or delete it in Partner Center, then upload again.\nNothing was changed on the Microsoft Store.",
    );
    store.pending = null;
    store.lastPublished = null;
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(/has no published submission/);
    expect(store.calls).not.toContain("POST /submissions");
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("stops before rendering when a planned locale has no store listing", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.listings = ["de-de"];
    const deps = dependencies();
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps))
      .rejects.toThrow(/^Microsoft Store has no listing for locale "en"; add the language to the app in Partner Center first$/);
    expect(store.calls).toEqual(["token", "GET /", "GET /submissions/pub-1"]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("deletes the submission when the update or the archive upload fails", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "PUT", path: "/submissions/sub-2", status: 400, body: { code: "InvalidParameterValue", message: "listings is invalid" } }];
    const update = await run({ project: projectPath, credentials: credentialsPath }, dependencies()).catch((caught: Error) => caught);
    expect((update as Error).message).toBe(
      "Microsoft Store update submission failed: 400 InvalidParameterValue: listings is invalid\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");

    store.calls = [];
    store.fail = [{ method: "PUT", path: "blob block" }];
    const upload = await run({ project: projectPath, credentials: credentialsPath }, dependencies()).catch((caught: Error) => caught);
    expect((upload as Error).message).toBe(
      "Azure Storage Put Block failed: 500 InternalError\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls).not.toContain("POST /submissions/sub-2/commit");
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
    expectNoSecrets((upload as Error).message);
  });

  it("deletes the submission when its listings differ from the published ones", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.createdListings = ["en-gb", "de-de"];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "The new submission's listings differ from the published submission's; review the listings in Partner Center\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    store.calls = [];
    store.createdListings = ["de-de"];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow(/^Microsoft Store has no listing for locale "en".*\nThe submission was deleted/);
    expect(store.calls).not.toContain("PUT /submissions/sub-2");
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
  });

  it("says when the failed submission cannot be deleted", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "PUT", path: "/submissions/sub-2" }, { method: "DELETE", path: "/submissions/sub-2", status: 409, body: { code: "InvalidState", message: "Cannot delete" } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "Microsoft Store update submission failed: 500 ServiceError: Backend error\nThe live listing is unchanged, but the in-progress submission sub-2 could not be deleted (Microsoft Store delete submission failed: 409 InvalidState: Cannot delete); delete it in Partner Center before uploading again.",
    );
  });

  it("deletes a rejected commit, but calls a commit without a response unknown", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "POST", path: "/commit", status: 409, body: { code: "InvalidState", message: "Not committable" } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow(/commit submission failed: 409 InvalidState: Not committable\nThe submission was deleted/);
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");

    store.fail = [];
    store.calls = [];
    const deps = dependencies();
    deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => String(input).endsWith("/commit")
      ? Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
      : fetch(input, init)) as typeof fetch;
    const error = await run({ project: projectPath, credentials: credentialsPath }, deps).catch((caught: Error) => caught);
    expect((error as Error).message).toBe(
      "Microsoft Store commit submission failed: network error (ECONNRESET)\nThe commit outcome of submission sub-2 is unknown; check Partner Center before uploading again.",
    );
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  it("deletes a submission whose commit fails and reports the reasons", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "CommitFailed", statusDetails: { errors: [{ code: "MissingFiles", details: "en-us-Screenshot-01.png is missing" }], warnings: [] } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "Microsoft Store rejected submission sub-2: MissingFiles: en-us-Screenshot-01.png is missing\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
  });

  it("reports the outcome unknown when the commit does not finish in time", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "CommitStarted" }];
    const deps = { ...dependencies(), pollIntervalMs: 1000, commitTimeoutMs: 5000 };
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(
      "Microsoft Store submission sub-2 is still CommitStarted\nThe commit outcome of submission sub-2 is unknown; check Partner Center before uploading again.",
    );
    expect(deps.sleep).toHaveBeenCalledTimes(5);
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  it("reports a committed submission that fails later without deleting it", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "PreProcessingFailed" }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow("Microsoft Store submission sub-2 was committed and is now PreProcessingFailed; review it in Partner Center.");
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  // The update and the cleanup delete both stall for the whole 1.5 s request timeout, so 3 s of the
  // default 5 s budget is deliberate waiting.
  it("times out a stalled request and deletes the submission", { timeout: 15_000 }, async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.stall = "/submissions/sub-2";
    await expect(run({ project: projectPath, credentials: credentialsPath }, { ...dependencies(), requestTimeoutMs: 1500 }))
      .rejects.toThrow(/^Microsoft Store update submission failed: network error \(timeout\)\nThe live listing is unchanged, but the in-progress submission sub-2 could not be deleted/);
  });

  it("reads the saved key but changes the store only after a confirmation", async () => {
    const { projectPath, credentialsPath, root } = await fixture();
    const keys = createStoreCredentialStore(root);
    await keys.setMicrosoft(await readFile(credentialsPath, "utf8"));
    const flags = { project: projectPath };
    const confirm = vi.fn<(plan: string) => Promise<boolean>>(async () => false);

    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys } }))
      .rejects.toThrow(/interactive terminal.*pass --credentials or MICROSOFT_STORE_CREDENTIALS_PATH/);
    expect(store.calls).toEqual([]);

    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys, confirm } }))
      .rejects.toThrow("Upload cancelled; nothing was changed on the Microsoft Store.");
    expect(confirm.mock.calls[0]![0]).toBe([
      "Microsoft Store 9NBLGGH4R315 (layout default)",
      "en-us Screenshot: upload win-one, win-two (replaces 2 current)",
      "Untouched listings: de-de",
      "After certification the submission is published per its publish mode: Manual",
    ].join("\n"));
    expect(store.calls).toEqual(["token", "GET /", "GET /submissions/pub-1"]);

    confirm.mockResolvedValue(true);
    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys, confirm } }))
      .resolves.toMatch(/Committed submission sub-2 with 2 screenshots; Partner Center status: PreProcessing$/);

    confirm.mockClear();
    await run({ ...flags, credentials: credentialsPath }, { ...dependencies(), savedKeys: { store: keys, confirm } });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("replaceSubmissionScreenshots", () => {
  it("drops never-uploaded images of a touched slot and leaves the input untouched", () => {
    const input: MicrosoftStoreSubmission = {
      listings: {
        "en-us": {
          baseListing: {
            images: [
              { fileName: "a.png", fileStatus: "PendingUpload", imageType: "XboxScreenshot" },
              { fileName: "b.png", fileStatus: "Uploaded", id: "b", imageType: "XboxScreenshot" },
              { fileName: "c.png", fileStatus: "Uploaded", id: "c", imageType: "Screenshot" },
            ],
          },
        },
      },
    };
    const before = structuredClone(input);
    const next = replaceSubmissionScreenshots(input, {
      locales: [{
        listing: "en-us",
        projectLocale: "en",
        slots: [{ imageType: "XboxScreenshot", replace: [], upload: [{ screenId: "x", screenName: "X", sizeId: "full-hd", relativePath: "en-us/XboxScreenshot/01.png" }] }],
      }],
      untouchedListings: [],
      entries: [],
      skipped: [],
    });
    expect(next.listings!["en-us"]!.baseListing!.images).toEqual([
      { fileName: "b.png", fileStatus: "PendingDelete", id: "b", imageType: "XboxScreenshot" },
      { fileName: "c.png", fileStatus: "Uploaded", id: "c", imageType: "Screenshot" },
      { fileName: "en-us-XboxScreenshot-01.png", fileStatus: "PendingUpload", imageType: "XboxScreenshot" },
    ]);
    expect(input).toEqual(before);
  });
});
