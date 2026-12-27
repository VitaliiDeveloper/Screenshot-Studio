// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runMicrosoftStoreUploadCommand } from "@screenshot-studio/cli/microsoft-store-upload";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { holdAgentRun } from "@web/lib/agents/agent-run-test-support.js";
import { projectSessionRegistry, type LocalProjectSession } from "@web/lib/session/project-session.server.js";
import { testMicrosoftCredentials } from "@web/lib/store-credentials-test-support.js";
import type { UploadPlanResponse } from "@web/lib/store-upload.js";
import type { UploadRouteDependencies } from "./handler.js";
import { POST as PLAN_POST } from "./plan/route.js";
import { POST } from "./route.js";
import {
  appleExample,
  editorRequestHeaders,
  operationId,
  setupUploadRouteContext,
  writingExportBundle,
} from "./upload-route-test-fixtures.js";

const { context, postPlan, postUpload } = setupUploadRouteContext();

describe("Microsoft Store upload", () => {
  const STORE_ID = "9NBLGGH4R315";
  const ACCESS_TOKEN = "fake-msstore-access-token";
  const SIGNATURE = "FAKESASSIGNATURE";
  const PARTNER_CENTER = "http://partner-center.test";
  let microsoft: LocalProjectSession;

  beforeEach(async () => {
    await cp(appleExample, join(context.root, "windows"), { recursive: true });
    const projectPath = join(context.root, "windows", "app-store-screenshots.json");
    const project = JSON.parse(await readFile(projectPath, "utf8")) as { layouts: Array<{ screens: Array<Record<string, unknown>> }>; publishing?: unknown };
    const android = project.layouts[0]!.screens.find(({ platform }) => platform === "android")!;
    const desktop = (id: string, name: string) => ({
      ...structuredClone(android), id, name, platform: "windows", device: "desktop", artboard: { width: 3840, height: 2160 }, elements: [],
    });
    project.layouts[0]!.screens.push(desktop("win-one", "Windows one"), desktop("win-two", "Windows two"));
    project.publishing = { microsoft: { storeId: STORE_ID } };
    await writeFile(projectPath, JSON.stringify(project));
    microsoft = { projectId: "windows-project", projectPath } as LocalProjectSession;
    await context.credentials.setMicrosoft(JSON.stringify(testMicrosoftCredentials()));
  });

  type MicrosoftPlan = Extract<UploadPlanResponse, { store: "microsoft" }>;

  const microsoftPlan = async () => {
    const response = await postPlan(microsoft, { store: "microsoft" });
    return { status: response.status, body: await response.json() as MicrosoftPlan & { code?: string; error?: string } };
  };

  const microsoftUpload = (body: Record<string, unknown>, revision: string, dependencies: UploadRouteDependencies = {}) =>
    postUpload(microsoft, { store: "microsoft", ...body }, revision, dependencies);

  const committedReport = { store: "microsoft", storeId: STORE_ID, layoutId: "default", dryRun: false, committed: true, locales: [], untouchedListings: [], skipped: [] };

  it("plans the Windows slots offline with a hash bound to the project revision", async () => {
    const { status, body } = await microsoftPlan();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      store: "microsoft",
      identifier: STORE_ID,
      layoutId: "default",
      credentialsConfigured: true,
      plan: {
        locales: [{
          listing: null,
          slots: [{ imageType: "Screenshot", replace: null }],
        }],
        untouchedListings: null,
      },
    });
    expect(body.plan.locales[0]!.slots[0]!.upload.map(({ screenId }) => screenId)).toEqual(["win-one", "win-two"]);
    // Only the layout's Windows screens are planned, as `screenshots upload --store microsoft` does.
    expect(body.plan.skipped).toEqual([]);
    expect(body.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await microsoftPlan()).body.planHash).toBe(body.planHash);

    await context.credentials.clear("microsoft");
    const unconfigured = await microsoftPlan();
    expect(unconfigured.body.credentialsConfigured).toBe(false);
  });

  it("explains a missing Store ID and a layout without Windows screens", async () => {
    const project = JSON.parse(await readFile(microsoft.projectPath, "utf8")) as { layouts: Array<{ screens: Array<{ platform: string }> }>; publishing?: unknown };
    delete project.publishing;
    await writeFile(microsoft.projectPath, JSON.stringify(project));
    const missing = await microsoftPlan();
    expect(missing.status).toBe(409);
    expect(missing.body).toMatchObject({ code: "missing-identifier", error: "This project has no Microsoft Store ID; set it in Stores" });

    project.publishing = { microsoft: { storeId: STORE_ID } };
    project.layouts[0]!.screens = project.layouts[0]!.screens.filter(({ platform }) => platform !== "windows");
    await writeFile(microsoft.projectPath, JSON.stringify(project));
    const empty = await microsoftPlan();
    expect(empty.status).toBe(422);
    expect(empty.body.error).toContain("platform=windows");
  });

  it("refuses without the reviewed hash, after an edit, and without a configured key", async () => {
    const run = vi.fn<typeof runMicrosoftStoreUploadCommand>(async () => JSON.stringify(committedReport));
    const reviewed = await microsoftPlan();
    const unconfirmed = await microsoftUpload({ planHash: "0".repeat(64) }, reviewed.body.revision, { runMicrosoftStoreUploadCommand: run });
    expect(unconfirmed.status).toBe(409);
    expect(await unconfirmed.json()).toMatchObject({ code: "plan-not-confirmed" });

    const project = JSON.parse(await readFile(microsoft.projectPath, "utf8")) as { layouts: Array<{ screens: Array<{ id: string; name: string }> }> };
    project.layouts[0]!.screens.find(({ id }) => id === "win-one")!.name = "Renamed";
    await writeFile(microsoft.projectPath, JSON.stringify(project));
    const { revision } = await readProjectSnapshot(microsoft.projectPath);
    const stale = await microsoftUpload({ planHash: reviewed.body.planHash }, revision, { runMicrosoftStoreUploadCommand: run });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "plan-stale" });

    const fresh = await microsoftPlan();
    await context.credentials.clear("microsoft");
    const unconfigured = await microsoftUpload({ planHash: fresh.body.planHash }, fresh.body.revision, { runMicrosoftStoreUploadCommand: run });
    expect(unconfigured.status).toBe(409);
    expect(await unconfigured.json()).toMatchObject({ code: "not-configured" });
    expect(run).not.toHaveBeenCalled();
  });

  it("hands the command the key file path only, once per confirmation", async () => {
    const run = vi.fn<typeof runMicrosoftStoreUploadCommand>(async () => JSON.stringify(committedReport));
    const { body } = await microsoftPlan();
    const response = await microsoftUpload({ planHash: body.planHash, operationId }, body.revision, { runMicrosoftStoreUploadCommand: run });
    expect(response.status).toBe(201);
    expect((await response.json()).report).toEqual(committedReport);
    const [flags, , dependencies] = run.mock.calls[0]!;
    expect(flags).toEqual({
      project: microsoft.projectPath,
      store: "microsoft",
      layout: "default",
      credentials: await context.credentials.microsoftCredentialsPath(),
      json: "true",
    });
    expect(dependencies!.env).toEqual({});
    expect(context.progressRegistry.get(operationId)?.phase).toBe("ready");

    const replay = await microsoftUpload({ planHash: body.planHash }, body.revision, { runMicrosoftStoreUploadCommand: run });
    expect(replay.status).toBe(409);
    expect(run).toHaveBeenCalledOnce();
  });

  it("reports a Partner Center failure as a store error", async () => {
    const { body } = await microsoftPlan();
    const failing = vi.fn<typeof runMicrosoftStoreUploadCommand>(async () => {
      throw new Error("Microsoft Store app 9NBLGGH4R315 already has an in-progress submission (sub-1)");
    });
    const response = await microsoftUpload({ planHash: body.planHash, operationId }, body.revision, { runMicrosoftStoreUploadCommand: failing });
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("in-progress submission") });
    expect(context.progressRegistry.get(operationId)?.phase).toBe("failed");
  });

  it("drives the real Microsoft Store CLI upload through the editor's render and progress seams without leaking the key", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const calls: string[] = [];
    const listing = (images: unknown[]) => ({ baseListing: { title: "Launch", images } });
    const submission = (id: string) => ({
      id,
      targetPublishMode: "Manual",
      listings: {
        "en-us": listing([{ fileName: "old.png", fileStatus: "Uploaded", id: "old-shot", imageType: "Screenshot" }]),
        "de-de": listing([]),
      },
      ...(id === "pub-1" ? {} : { fileUploadUrl: `${PARTNER_CENTER}/blob/ingestion?sv=2014-02-14&sig=${SIGNATURE}` }),
    });
    const partnerCenter = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const path = url.pathname.replace(`/v1.0/my/applications/${STORE_ID}`, "");
      calls.push(url.pathname.startsWith("/blob/") ? `PUT blob ${url.searchParams.get("comp")}` : `${method} ${path || "/"}`);
      if (url.pathname.endsWith("/oauth2/token")) return Response.json({ access_token: ACCESS_TOKEN, expires_in: "3599" });
      if (url.pathname.startsWith("/blob/")) return new Response(null, { status: 201 });
      if (path === "") return Response.json({ id: STORE_ID, lastPublishedApplicationSubmission: { id: "pub-1" } });
      if (method === "GET" && path === "/submissions/pub-1") return Response.json(submission("pub-1"));
      if (method === "POST" && path === "/submissions") return Response.json(submission("sub-2"));
      if (method === "PUT" && path === "/submissions/sub-2") return Response.json(JSON.parse(String(init!.body)));
      if (method === "POST" && path === "/submissions/sub-2/commit") return Response.json({ status: "PreProcessing" });
      return Response.json({ code: "ResourceNotFound" }, { status: 404 });
    }) as typeof fetch;
    const realMicrosoftUpload: typeof runMicrosoftStoreUploadCommand = (flags, specs, dependencies) => runMicrosoftStoreUploadCommand(flags, specs, {
      ...dependencies,
      fetch: partnerCenter,
      endpoints: { apiRoot: PARTNER_CENTER, authorityRoot: `${PARTNER_CENTER}/aad`, isUploadUrl: (url) => url.origin === PARTNER_CENTER },
      createRenderBrowserSession: (async () => ({ close: async () => undefined })) as never,
    });
    const exportBundle = writingExportBundle();
    const { body: reviewed } = await microsoftPlan();

    const response = await microsoftUpload({ planHash: reviewed.planHash, operationId }, reviewed.revision, {
      runMicrosoftStoreUploadCommand: realMicrosoftUpload,
      exportBundle,
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(JSON.parse(text).report).toMatchObject({
      store: "microsoft",
      storeId: STORE_ID,
      committed: true,
      submission: { id: "sub-2", status: "PreProcessing", targetPublishMode: "Manual" },
      untouchedListings: ["de-de"],
      locales: [{ listing: "en-us", slots: [{ imageType: "Screenshot", replace: [{ id: "old-shot" }] }] }],
    });
    expect(exportBundle).toHaveBeenCalledOnce();
    expect(exportBundle.mock.calls[0]![0].baseUrl).toBe("http://localhost:3000");
    expect(calls).toEqual([
      "POST /aad/11111111-2222-4333-8444-555555555555/oauth2/token",
      "GET /",
      "GET /submissions/pub-1",
      "POST /submissions",
      "PUT /submissions/sub-2",
      "PUT blob block",
      "PUT blob blocklist",
      "POST /submissions/sub-2/commit",
    ]);
    expect(context.progressRegistry.get(operationId)?.phase).toBe("ready");

    const { clientSecret, clientId } = testMicrosoftCredentials();
    for (const exposed of [text, JSON.stringify(reviewed)]) {
      for (const secret of [clientSecret, clientId, ACCESS_TOKEN, SIGNATURE, PARTNER_CENTER, "store-credentials"]) {
        expect(exposed).not.toContain(secret);
      }
    }
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it("refuses a Microsoft Store plan and upload while an editor-started agent runs on the project", async () => {
    const opened = await projectSessionRegistry.openLocal(microsoft.projectPath);
    const { revision } = await readProjectSnapshot(microsoft.projectPath);
    const headers = editorRequestHeaders(opened);
    const release = await holdAgentRun(join(context.root, "windows"));
    try {
      const planned = await PLAN_POST(new Request("http://localhost:3000/api/upload/plan", {
        method: "POST", headers, body: JSON.stringify({ store: "microsoft" }),
      }));
      expect(planned.status).toBe(423);
      const uploaded = await POST(new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { ...headers, "if-match": `"${revision}"` },
        body: JSON.stringify({ store: "microsoft", planHash: "0".repeat(64) }),
      }));
      expect(uploaded.status).toBe(423);
      expect(await uploaded.json()).toMatchObject({ code: "agent-running" });
    } finally {
      release();
    }
  });

  it("refuses a Microsoft Store plan from a foreign host", async () => {
    const response = await PLAN_POST(new Request("http://localhost:3000/api/upload/plan", {
      method: "POST",
      headers: { host: "rebound.example:3000", "content-type": "application/json", "x-project-id": "any" },
      body: JSON.stringify({ store: "microsoft" }),
    }));
    expect(response.status).toBe(403);
  });
});
