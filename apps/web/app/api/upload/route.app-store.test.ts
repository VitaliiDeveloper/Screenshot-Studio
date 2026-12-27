// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  APP_ID,
  ISSUER_ID,
  KEY_ID,
  startAppStoreConnectMock,
  type MockAppStoreConnect,
} from "@screenshot-studio/cli/app-store-connect-test-support";
import { runAppStoreUploadCommand } from "@screenshot-studio/cli/app-store-upload";
import { holdAgentRun } from "@web/lib/agents/agent-run-test-support.js";
import { projectSessionRegistry, type LocalProjectSession } from "@web/lib/session/project-session.server.js";
import type { UploadPlanResponse } from "@web/lib/store-upload.js";
import type { UploadRouteDependencies } from "./handler.js";
import { POST as PLAN_POST } from "./plan/route.js";
import {
  appleExample,
  editorRequestHeaders,
  operationId,
  setupUploadRouteContext,
  writingExportBundle,
} from "./upload-route-test-fixtures.js";

const { context, postPlan, postUpload } = setupUploadRouteContext();

describe("App Store Connect upload", () => {
  let asc: MockAppStoreConnect;
  let privatePem: string;
  let closeMock: () => Promise<void>;
  let apple: LocalProjectSession;

  beforeEach(async () => {
    ({ asc, privatePem, close: closeMock } = await startAppStoreConnectMock());
    await cp(appleExample, join(context.root, "apple"), { recursive: true });
    const projectPath = join(context.root, "apple", "app-store-screenshots.json");
    const project = JSON.parse(await readFile(projectPath, "utf8")) as Record<string, unknown>;
    project.publishing = { apple: { appId: APP_ID } };
    await writeFile(projectPath, JSON.stringify(project));
    apple = { projectId: "apple-project", projectPath } as LocalProjectSession;
    await context.credentials.setApple({ keyId: KEY_ID, issuerId: ISSUER_ID, privateKey: privatePem });
  });

  afterEach(async () => {
    await closeMock();
  });

  type ApplePlan = Extract<UploadPlanResponse, { store: "apple" }>;

  const applePlan = async (body: Record<string, unknown> = {}) => {
    const response = await postPlan(apple, { store: "apple", ...body }, { appStoreApiRoot: asc.origin });
    return { status: response.status, body: await response.json() as ApplePlan & { code?: string; error?: string } };
  };

  const appleUpload = (body: Record<string, unknown>, revision: string, dependencies: UploadRouteDependencies = {}) =>
    postUpload(apple, { store: "apple", ...body }, revision, { appStoreApiRoot: asc.origin, ...dependencies });

  /** The real command with the test-only seams the editor does not set: a fast poll and no browser. */
  const realAppleUpload: typeof runAppStoreUploadCommand = (flags, specs, dependencies) => runAppStoreUploadCommand(flags, specs, {
    ...dependencies,
    pollIntervalMs: 1,
    createRenderBrowserSession: (async () => ({ close: async () => undefined })) as never,
  });

  it("plans the App Store sets with the only editable version of the platform", async () => {
    const project = JSON.parse(await readFile(apple.projectPath, "utf8")) as { layouts: Array<{ screens: Array<{ id: string }> }> };
    const hero = project.layouts[0]!.screens.find(({ id }) => id === "hero")!;
    project.layouts[0]!.screens.push({ ...structuredClone(hero), id: "duo", name: "Duo", storeTargetId: "duo-inner" } as never);
    await writeFile(apple.projectPath, JSON.stringify(project));
    const { status, body } = await applePlan();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      store: "apple",
      identifier: APP_ID,
      credentialsConfigured: true,
      versions: [{ platform: "IOS", editable: [{ versionString: "1.2", state: "PREPARE_FOR_SUBMISSION" }], selected: "1.2" }],
      version: null,
      blocked: null,
      plan: {
        locales: [{
          platform: "IOS",
          locale: "en-US",
          projectLocale: "en",
          sets: [{ displayType: "APP_IPHONE_61", replace: null }],
        }],
      },
    });
    expect(body.plan.locales[0]!.sets[0]!.upload.map(({ screenId }) => screenId)).toEqual(["hero", "save-fast", "stay-organized"]);
    expect(body.plan.skipped).toEqual([
      { screenId: "duo", platform: "apple", device: "iphone", sizeId: "duo-inner", reason: expect.stringMatching(/\S/) },
    ]);
    expect(asc.calls).toEqual([`GET /apps/${APP_ID}/appStoreVersions`]);
  });

  it("asks for a version where a platform has several, and hashes the choice", async () => {
    asc.versions.push({ id: "ver-2", versionString: "1.3", appVersionState: "READY_FOR_REVIEW" });
    const open = await applePlan();
    expect(open.status).toBe(200);
    expect(open.body.versions).toEqual([{
      platform: "IOS",
      editable: [{ versionString: "1.2", state: "PREPARE_FOR_SUBMISSION" }, { versionString: "1.3", state: "READY_FOR_REVIEW" }],
      selected: null,
    }]);
    const unpicked = await appleUpload({ planHash: open.body.planHash }, open.body.revision, { runAppStoreUploadCommand: vi.fn() });
    expect(unpicked.status).toBe(409);
    expect(await unpicked.json()).toMatchObject({ code: "version-required" });

    const picked = await applePlan({ version: "1.3" });
    expect(picked.body).toMatchObject({ version: "1.3", versions: [{ selected: "1.3" }] });
    expect(picked.body.planHash).not.toBe(open.body.planHash);
    expect((await applePlan({ version: "1.2" })).body.planHash).not.toBe(picked.body.planHash);

    const unknown = await applePlan({ version: "9.9" });
    expect(unknown.status).toBe(422);
    expect(unknown.body).toMatchObject({ code: "unknown-version", error: expect.stringContaining("1.2, 1.3") });
    expect(unknown.body.error).not.toContain("9.9");

    // The hash binds the choice: confirming the 1.3 plan with another version is a stale plan.
    const swapped = await appleUpload({ planHash: picked.body.planHash, version: "1.2" }, picked.body.revision, { runAppStoreUploadCommand: vi.fn() });
    expect(swapped.status).toBe(409);
    expect(await swapped.json()).toMatchObject({ code: "plan-stale" });
  });

  it("keeps the plan hash when App Store Connect lists the versions in another order", async () => {
    asc.versions.push({ id: "ver-0", versionString: "1.1", appVersionState: "READY_FOR_REVIEW" });
    const first = await applePlan({ version: "1.2" });
    expect(first.body.versions![0]!.editable.map(({ versionString }) => versionString)).toEqual(["1.1", "1.2"]);
    asc.versions.reverse();
    expect((await applePlan({ version: "1.2" })).body.planHash).toBe(first.body.planHash);
  });

  it("passes the picked version, the key path and the ids to the command only", async () => {
    asc.versions.push({ id: "ver-2", versionString: "1.3", appVersionState: "READY_FOR_REVIEW" });
    const { body } = await applePlan({ version: "1.3" });
    const run = vi.fn<typeof runAppStoreUploadCommand>(async () => ({ output: JSON.stringify({ store: "apple" }), exitCode: 0 }));
    const response = await appleUpload({ planHash: body.planHash, version: "1.3" }, body.revision, { runAppStoreUploadCommand: run });
    expect(response.status).toBe(201);
    const [flags, , dependencies] = run.mock.calls[0]!;
    const stored = (await context.credentials.appleCredentials())!;
    expect(flags).toEqual({ project: apple.projectPath, store: "apple", layout: "default", "key-path": stored.keyPath, version: "1.3", json: "true" });
    expect(dependencies!.env).toMatchObject({ APP_STORE_CONNECT_KEY_ID: KEY_ID, APP_STORE_CONNECT_ISSUER_ID: ISSUER_ID });
    expect(dependencies!.apiRoot).toBe(asc.origin);
    expect(process.env.APP_STORE_CONNECT_KEY_ID).toBeUndefined();
    expect(process.env.APP_STORE_CONNECT_ISSUER_ID).toBeUndefined();
  });

  it("refuses an upload once App Store Connect versions changed after the review", async () => {
    const { body } = await applePlan();
    asc.versions[0]!.appVersionState = "READY_FOR_REVIEW";
    const run = vi.fn<typeof runAppStoreUploadCommand>();
    const response = await appleUpload({ planHash: body.planHash }, body.revision, { runAppStoreUploadCommand: run });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "plan-stale" });
    expect(run).not.toHaveBeenCalled();
  });

  it("explains a platform without an editable version and refuses its upload", async () => {
    asc.versions = [];
    const { status, body } = await applePlan();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      versions: [{ platform: "IOS", editable: [], selected: null }],
      blocked: "IOS has no editable version; create one in App Store Connect first",
    });
    const response = await appleUpload({ planHash: body.planHash }, body.revision, { runAppStoreUploadCommand: vi.fn() });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "version-unavailable" });

    const project = JSON.parse(await readFile(apple.projectPath, "utf8")) as { layouts: Array<{ screens: Array<{ id: string }> }> };
    const hero = project.layouts[0]!.screens.find(({ id }) => id === "hero")!;
    project.layouts[0]!.screens.push({ ...structuredClone(hero), id: "mac", name: "Mac", device: "macos", artboard: { width: 1440, height: 900 } } as never);
    await writeFile(apple.projectPath, JSON.stringify(project));
    expect((await applePlan()).body.blocked).toBe("IOS and MAC_OS have no editable version; create one in App Store Connect first");
  });

  it("plans offline without a key and refuses the upload", async () => {
    await context.credentials.clear("apple");
    const { status, body } = await applePlan();
    expect(status).toBe(200);
    expect(body).toMatchObject({ credentialsConfigured: false, versions: null });
    expect(asc.calls).toEqual([]);
    const response = await appleUpload({ planHash: body.planHash }, body.revision, { runAppStoreUploadCommand: vi.fn() });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "not-configured" });
  });

  it("reports a rejected key as a store failure without echoing it", async () => {
    await context.credentials.setApple({ keyId: "OTHERKEY12", issuerId: ISSUER_ID, privateKey: privatePem });
    const { status, body } = await applePlan();
    expect(status).toBe(502);
    expect(body.error).toContain("401");
    expect(JSON.stringify(body)).not.toContain("OTHERKEY12");
  });

  it("drives the real Apple CLI upload through the editor's render and progress seams without leaking the key", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const exportBundle = writingExportBundle();
    const { body: reviewed } = await applePlan();
    const response = await appleUpload({ planHash: reviewed.planHash, operationId }, reviewed.revision, {
      runAppStoreUploadCommand: realAppleUpload,
      exportBundle,
    });
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(JSON.parse(text).report).toMatchObject({
      store: "apple",
      appId: APP_ID,
      versions: [{ platform: "IOS", versionString: "1.2" }],
      locales: [{ locale: "en-US", sets: [{ displayType: "APP_IPHONE_61", replace: [{ id: "old-a" }, { id: "old-b" }], state: "replaced" }] }],
    });
    expect(exportBundle).toHaveBeenCalledOnce();
    expect(exportBundle.mock.calls[0]![0].baseUrl).toBe("http://localhost:3000");
    expect(asc.calls.filter((call) => call === "POST /appScreenshots")).toHaveLength(3);
    expect(context.progressRegistry.get(operationId)?.phase).toBe("ready");

    const planText = JSON.stringify(reviewed);
    for (const exposed of [text, planText]) {
      expect(exposed).not.toContain(privatePem.split("\n")[1]!);
      expect(exposed).not.toContain(KEY_ID);
      expect(exposed).not.toContain(ISSUER_ID);
      expect(exposed).not.toContain("store-credentials");
      expect(exposed).not.toContain(asc.origin);
      for (const { token } of asc.tokens) expect(exposed).not.toContain(token.split(".")[2]!);
    }
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });

  it("returns the per-set report when App Store Connect stops the upload part-way", async () => {
    asc.fail.push({ method: "DELETE", path: "/appScreenshots/old-b" });
    const { body: reviewed } = await applePlan();
    const response = await appleUpload({ planHash: reviewed.planHash, operationId }, reviewed.revision, {
      runAppStoreUploadCommand: realAppleUpload,
      exportBundle: writingExportBundle(),
    });
    expect(response.status).toBe(201);
    const { report } = await response.json() as { report: { locales: Array<{ sets: Array<{ state: string; error?: string }> }> } };
    expect(report.locales[0]!.sets[0]).toMatchObject({ state: "partial", error: expect.stringContaining("cannot be changed now") });
    expect(context.progressRegistry.get(operationId)?.phase).toBe("failed");
  });

  it("refuses an Apple plan while an editor-started agent runs on the project", async () => {
    const opened = await projectSessionRegistry.openLocal(apple.projectPath);
    const release = await holdAgentRun(join(context.root, "apple"));
    try {
      const response = await PLAN_POST(new Request("http://localhost:3000/api/upload/plan", {
        method: "POST",
        headers: editorRequestHeaders(opened),
        body: JSON.stringify({ store: "apple" }),
      }));
      expect(response.status).toBe(423);
      expect(await response.json()).toMatchObject({ code: "agent-running" });
      expect(asc.calls).toEqual([]);
    } finally {
      release();
    }
  });
});
