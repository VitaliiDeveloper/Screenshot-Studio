// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { exportBundle as exportBundleType } from "@screenshot-studio/cli/export";
import { ProjectChangedSincePlanError } from "@screenshot-studio/cli/export-command";
import { runUploadCommand } from "@screenshot-studio/cli/upload";
import { readProjectSnapshot } from "@screenshot-studio/core/storage";
import { holdAgentRun } from "@web/lib/agents/agent-run-test-support.js";
import { projectSessionRegistry } from "@web/lib/session/project-session.server.js";
import type { UploadRouteDependencies } from "./handler.js";
import { POST } from "./route.js";
import { editorRequestHeaders, operationId, setupUploadRouteContext } from "./upload-route-test-fixtures.js";

const { context, postPlan, postUpload } = setupUploadRouteContext();

const report = {
  store: "google", packageName: "com.example.screenshots", layoutId: "default", dryRun: false, committed: true,
  locales: [], untouchedLocales: [], skipped: [],
};

type UploadDependencies = NonNullable<Parameters<typeof runUploadCommand>[2]>;

function fakeUpload(behaviour?: (dependencies: UploadDependencies) => Promise<void>) {
  return vi.fn<typeof runUploadCommand>(async (_flags, _specs, dependencies) => {
    await behaviour?.(dependencies!);
    return JSON.stringify(report);
  });
}

async function reviewPlan(dependencies: UploadRouteDependencies = {}) {
  const response = await postPlan(context.session, { store: "google" }, dependencies);
  expect(response.status).toBe(200);
  return response.json() as Promise<{ planHash: string; revision: string } & Record<string, unknown>>;
}

const upload = (body: unknown, revision: string, dependencies: UploadRouteDependencies) =>
  postUpload(context.session, body, revision, dependencies);

describe("upload plan", () => {
  it("returns the CLI plan for the layout with a hash bound to the project revision", async () => {
    const plan = await reviewPlan();
    expect(plan).toMatchObject({
      store: "google",
      identifier: "com.example.screenshots",
      layoutId: "default",
      credentialsConfigured: true,
      plan: {
        locales: [{
          locale: "en-US",
          projectLocale: "en",
          slots: [{ imageType: "phoneScreenshots", upload: [{ screenId: "phone", screenName: "Phone" }], replace: null }],
        }],
        untouchedLocales: null,
        skipped: [],
      },
    });
    expect(plan.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect((await reviewPlan()).planHash).toBe(plan.planHash);
  });

  it("explains a missing package name and an unsupported store", async () => {
    const path = context.session.projectPath;
    const project = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    delete project.publishing;
    await writeFile(path, JSON.stringify(project));
    const missing = await postPlan(context.session, { store: "google" });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ code: "missing-identifier" });
    expect((await postPlan(context.session, { store: "nope" })).status).toBe(422);
  });
});

describe("upload", () => {
  it("refuses a request without the hash of a reviewed plan", async () => {
    const runUpload = fakeUpload();
    const { revision } = await reviewPlan();
    const missing = await upload({ store: "google" }, revision, { runUploadCommand: runUpload });
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({ code: "plan-not-confirmed" });
    const forged = await upload({ store: "google", planHash: "0".repeat(64) }, revision, { runUploadCommand: runUpload });
    expect(forged.status).toBe(409);
    expect(runUpload).not.toHaveBeenCalled();
  });

  it("keeps each tab's reviewed plan confirmable when two tabs review different layouts", async () => {
    const project = JSON.parse(await readFile(context.session.projectPath, "utf8")) as { layouts: Array<{ id: string; name: string }> };
    project.layouts.push({ ...structuredClone(project.layouts[0]!), id: "second", name: "Second" });
    await writeFile(context.session.projectPath, JSON.stringify(project));
    const review = async (layout: string) => (await postPlan(context.session, { store: "google", layout }))
      .json() as Promise<{ planHash: string; revision: string }>;
    const first = await review("default");
    const second = await review("second");
    expect(second.planHash).not.toBe(first.planHash);

    const runUpload = fakeUpload();
    const confirmFirst = await upload({ store: "google", layout: "default", planHash: first.planHash }, first.revision, { runUploadCommand: runUpload });
    expect(confirmFirst.status).toBe(201);
    const confirmSecond = await upload({ store: "google", layout: "second", planHash: second.planHash }, second.revision, { runUploadCommand: runUpload });
    expect(confirmSecond.status).toBe(201);
    expect(runUpload.mock.calls.map(([flags]) => flags.layout)).toEqual(["default", "second"]);
  });

  it("refuses a stale hash once the project was edited after the plan", async () => {
    const runUpload = fakeUpload();
    const { planHash } = await reviewPlan();
    const project = JSON.parse(await readFile(context.session.projectPath, "utf8")) as { layouts: { screens: { name: string }[] }[] };
    project.layouts[0]!.screens[0]!.name = "Renamed";
    await writeFile(context.session.projectPath, JSON.stringify(project));
    const { revision } = await readProjectSnapshot(context.session.projectPath);

    const response = await upload({ store: "google", planHash }, revision, { runUploadCommand: runUpload });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "plan-stale" });
    expect(runUpload).not.toHaveBeenCalled();
  });

  it("runs the CLI upload once for a confirmed plan and returns its report", async () => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn")];
    const exportBundle = vi.fn(async () => "/tmp/bundle.zip");
    const runUpload = fakeUpload(async (dependencies) => {
      expect(dependencies.createRenderBrowserSession).toBeTypeOf("function");
      const server = await dependencies.startWebServer!();
      expect(server.url).toBe("http://localhost:3000");
      const { revision } = await readProjectSnapshot(context.session.projectPath);
      await dependencies.exportBundle!({ projectRevision: revision } as never);
      dependencies.warn!("Warning: low contrast");
    });
    const { planHash, revision } = await reviewPlan();

    const response = await upload({ store: "google", planHash, operationId }, revision, { runUploadCommand: runUpload, exportBundle });
    expect(response.status).toBe(201);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ report, warnings: ["Warning: low contrast"] });
    expect(runUpload.mock.calls[0]![0]).toEqual({
      project: context.session.projectPath,
      store: "google",
      layout: "default",
      "service-account": await context.credentials.googleServiceAccountPath(),
      json: "true",
    });
    expect(exportBundle).toHaveBeenCalledOnce();
    expect(context.progressRegistry.get(operationId)).toMatchObject({ phase: "ready", completed: 1, total: 1 });

    const privateKey = (JSON.parse(context.serviceAccount) as { private_key: string }).private_key;
    expect(body).not.toContain(privateKey.split("\n")[1]);
    expect(body).not.toContain("store-credentials");
    for (const log of logs) expect(log).not.toHaveBeenCalled();

    const replay = await upload({ store: "google", planHash, operationId }, revision, { runUploadCommand: runUpload, exportBundle });
    expect(replay.status).toBe(409);
    expect(runUpload).toHaveBeenCalledOnce();
  });

  it("stops before rendering a revision other than the reviewed one", async () => {
    const exportBundle = vi.fn(async () => "/tmp/bundle.zip");
    const runUpload = fakeUpload(async (dependencies) => {
      await dependencies.exportBundle!({ projectRevision: "other" } as never);
    });
    const { planHash, revision } = await reviewPlan();
    const response = await upload({ store: "google", planHash, operationId }, revision, { runUploadCommand: runUpload, exportBundle });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "plan-stale" });
    expect(exportBundle).not.toHaveBeenCalled();
    expect(context.progressRegistry.get(operationId)?.phase).toBe("failed");
  });

  it("reports a project changed between the command's plan and its render as a stale plan", async () => {
    const runUpload = fakeUpload(async () => {
      throw new ProjectChangedSincePlanError("changed");
    });
    const { planHash, revision } = await reviewPlan();
    const response = await upload({ store: "google", planHash, operationId }, revision, { runUploadCommand: runUpload });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "plan-stale" });
  });

  it("refuses without a configured key and reports CLI failures", async () => {
    const { planHash, revision } = await reviewPlan();
    await context.credentials.clear("google");
    const unconfigured = await upload({ store: "google", planHash }, revision, { runUploadCommand: fakeUpload() });
    expect(unconfigured.status).toBe(409);
    expect(await unconfigured.json()).toMatchObject({ code: "not-configured" });

    await context.credentials.setGoogle(context.serviceAccount);
    const second = await reviewPlan();
    const failing = vi.fn<typeof runUploadCommand>(async () => {
      throw new Error("Google Play edits.insert failed: 403 The caller does not have permission");
    });
    const failed = await upload({ store: "google", planHash: second.planHash }, revision, { runUploadCommand: failing });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toMatchObject({ error: expect.stringContaining("403") });
  });

  it("drives the real CLI upload through the editor's render and progress seams", async () => {
    const calls: string[] = [];
    const playFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url.pathname}`);
      const json = (body: unknown) => Response.json(body);
      if (url.pathname === "/token") return json({ access_token: "token-sentinel" });
      if (method === "POST" && url.pathname.endsWith("/edits")) return json({ id: "edit-1" });
      if (url.pathname.endsWith("/edits/edit-1/listings")) return json({ listings: [{ language: "en-US" }, { language: "de-DE" }] });
      if (method === "GET" && url.pathname.endsWith("/phoneScreenshots")) return json({ images: [{ id: "old" }] });
      return json({});
    }) as typeof fetch;
    const exportBundle = vi.fn<typeof exportBundleType>(async ({ outDir, entries }) => {
      for (const entry of entries) {
        await mkdir(dirname(join(outDir, entry.relativePath)), { recursive: true });
        await writeFile(join(outDir, entry.relativePath), "png");
      }
      return join(outDir, "bundle.zip");
    });
    const realUpload: typeof runUploadCommand = (flags, specs, dependencies) => runUploadCommand(flags, specs, {
      ...dependencies,
      fetch: playFetch,
      endpoints: { apiRoot: "http://play.test", tokenUrl: "http://play.test/token" },
      createRenderBrowserSession: (async () => ({ close: async () => undefined })) as never,
    });
    const { planHash, revision } = await reviewPlan();

    const response = await upload({ store: "google", planHash, operationId }, revision, { runUploadCommand: realUpload, exportBundle });
    const body = await response.text();
    expect(response.status, body).toBe(201);
    expect(JSON.parse(body).report).toMatchObject({
      committed: true,
      packageName: "com.example.screenshots",
      untouchedLocales: ["de-DE"],
      locales: [{ locale: "en-US", slots: [{ imageType: "phoneScreenshots", replace: [{ id: "old" }] }] }],
    });
    // The wrapper accepted the revision the stable export lease renders, so it matches the plan's.
    expect(exportBundle).toHaveBeenCalledOnce();
    expect(exportBundle.mock.calls[0]![0].baseUrl).toBe("http://localhost:3000");
    expect(calls).toContain("POST /androidpublisher/v3/applications/com.example.screenshots/edits/edit-1:commit");
    expect(body).not.toContain("token-sentinel");
    expect(context.progressRegistry.get(operationId)?.phase).toBe("ready");
  });

  it("sends nothing to the store when one screen fails to render", async () => {
    const project = JSON.parse(await readFile(context.session.projectPath, "utf8")) as { layouts: Array<{ screens: Array<{ id: string; artboard: { width: number; height: number } }> }> };
    const phone = project.layouts[0]!.screens.find(({ id }) => id === "phone")!;
    project.layouts[0]!.screens.push({ ...structuredClone(phone), id: "broken" });
    await writeFile(context.session.projectPath, JSON.stringify(project));
    const calls: string[] = [];
    const playFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
      return Response.json({ access_token: "token-sentinel" });
    }) as typeof fetch;
    const renderScreenToPng = vi.fn(async ({ screenId, pixelRatio }: { screenId: string; pixelRatio: number }) => {
      if (screenId === "broken") throw new Error("Image missing or unreadable: assets/a.png");
      const { width, height } = phone.artboard;
      return sharp({ create: { width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio), channels: 3, background: "#000000" } }).png().toBuffer();
    });
    const { planHash, revision } = await reviewPlan();

    // No exportBundle override: the route's own wrapper runs the real bundle export.
    const response = await upload({ store: "google", planHash, operationId }, revision, {
      runUploadCommand: (flags, specs, dependencies) => runUploadCommand(flags, specs, {
        ...dependencies,
        fetch: playFetch,
        endpoints: { apiRoot: "http://play.test", tokenUrl: "http://play.test/token" },
        createRenderBrowserSession: (async () => ({ renderScreenToPng, close: async () => undefined })) as never,
      }),
    });

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('Failed to export screen "broken"') });
    expect(renderScreenToPng).toHaveBeenCalledTimes(2);
    expect(calls).toEqual(["POST /token"]);
    expect(context.progressRegistry.get(operationId)?.phase).toBe("failed");
  });

  it("is a 412 when the If-Match revision is not the current one", async () => {
    const { planHash } = await reviewPlan();
    const response = await upload({ store: "google", planHash }, "stale-revision", { runUploadCommand: fakeUpload() });
    expect(response.status).toBe(412);
  });
});

describe("agent isolation", () => {
  it("refuses an upload while an editor-started agent runs on the project", async () => {
    const opened = await projectSessionRegistry.openLocal(context.session.projectPath);
    const { revision } = await readProjectSnapshot(context.session.projectPath);
    const release = await holdAgentRun(join(context.root, "project"));
    try {
      const response = await POST(new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { ...editorRequestHeaders(opened), "if-match": `"${revision}"` },
        body: JSON.stringify({ store: "google", planHash: "0".repeat(64) }),
      }));
      expect(response.status).toBe(423);
      expect(await response.json()).toMatchObject({ code: "agent-running" });
    } finally {
      release();
    }
  });

  it("source-import tripwire: agent routes and agent runtime import no upload or key-store module", async () => {
    const roots = [
      fileURLToPath(new URL("../agents", import.meta.url)),
      fileURLToPath(new URL("../../../lib/agents", import.meta.url)),
    ];
    const offenders: string[] = [];
    for (const directory of roots) {
      for (const entry of await readdir(directory, { recursive: true })) {
        if (!/\.tsx?$/.test(entry)) continue;
        const source = await readFile(join(directory, entry), "utf8");
        if (/store-credentials|store-upload|api\/upload|cli\/upload|app-store-upload|app-store-connect|microsoft-store/.test(source)) offenders.push(entry);
      }
    }
    expect(offenders).toEqual([]);
  });
});
