// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import { projectRevision } from "@screenshot-studio/core/storage";
import { agentEnv } from "@web/lib/agents/agents.server";
import { PROJECT_SESSION_COOKIE, projectSessionRegistry } from "@web/lib/session/project-session.server";
import { GET, POST } from "./route";

const testUrl = "http://localhost/api/artwork";
const options = { prompt: "Three tomatoes dancing", quality: "medium", approval: "generate-one" };
const provider = vi.fn<typeof fetch>();
let image: Buffer;
let headers: Record<string, string>;
let directory: string;
let closeProject: () => void;

function request(values: Record<string, string | Blob> = options, overrides: Record<string, string> = {}) {
  const form = new FormData();
  for (const [field, value] of Object.entries(values)) form.append(field, value);
  return new Request(testUrl, { method: "POST", body: form, headers: { ...headers, ...overrides } });
}

beforeAll(async () => {
  image = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: "#12345680" } }).png().toBuffer();
});

beforeEach(async () => {
  directory = await makeTempRoot("artwork-");
  const path = join(directory, "app-store-screenshots.json");
  const project = await readFile(new URL("../../../../../fixtures/sample/app-store-screenshots.json", import.meta.url));
  await writeFile(path, project);
  const session = await projectSessionRegistry.openLocal(path);
  closeProject = () => { projectSessionRegistry.close(session.descriptor.sessionId, session.projectId); };
  headers = {
    cookie: `${PROJECT_SESSION_COOKIE}=${encodeURIComponent(session.descriptor.sessionId)}`,
    "x-project-id": session.projectId,
    "if-match": `"${projectRevision(project)}"`,
    origin: "http://localhost",
  };
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("SCREENSHOT_STUDIO_OPENAI_API_KEY", "unit-test-only");
});

afterEach(async () => {
  closeProject();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  provider.mockReset();
  await removeTempRoots();
});

describe("optional OpenAI artwork", () => {
  it("uses only the dedicated opt-in setting and keeps it out of agents and responses", async () => {
    expect(agentEnv({ NODE_ENV: "test", SCREENSHOT_STUDIO_OPENAI_API_KEY: "unit-test-only" })).not.toHaveProperty("SCREENSHOT_STUDIO_OPENAI_API_KEY");
    expect(await (await GET(new Request(testUrl, { headers }))).json()).toEqual({ available: true });
    vi.stubEnv("SCREENSHOT_STUDIO_OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_API_KEY", "unrelated");
    expect(await (await GET(new Request(testUrl, { headers }))).json()).toEqual({ available: false });
    expect((await POST(request())).status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
  });

  it("requires the current project, explicit approval and a valid prompt before spending", async () => {
    expect((await POST(request(options, { "x-project-id": "different" }))).status).toBe(409);
    expect((await POST(request(options, { "if-match": '"different"' }))).status).toBe(412);
    expect((await POST(request(options, { origin: "http://localhost:9000" }))).status).toBe(403);
    const invalid: Record<string, string | Blob>[] = [
      { approval: "" }, { quality: "auto" }, { prompt: " " }, { prompt: "a".repeat(4001) },
      { reference: "file:///unrelated" }, { reference: new Blob(["invalid"], { type: "image/png" }) },
    ];
    for (const input of invalid) {
      expect((await POST(request({ ...options, ...input }))).status).toBe(400);
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("does not start a paid call for an oversized body or a cancelled preview", async () => {
    const reference = new Blob([new Uint8Array(11 * 1024 * 1024)]);
    expect((await POST(request({ ...options, reference }))).status).toBe(413);
    const cancelled = new Request(request(), { signal: AbortSignal.abort() });
    expect((await POST(cancelled)).status).toBe(408);
    expect(provider).not.toHaveBeenCalled();
  });

  it("requests one fixed-size transparent preview and leaves the project untouched", async () => {
    provider.mockResolvedValueOnce(Response.json({ data: [{ b64_json: image.toString("base64") }] }));
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
    expect(provider).toHaveBeenCalledOnce();
    const [url, init] = provider.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({
      model: "gpt-image-2.6-flare", n: 1, prompt: options.prompt, quality: "medium",
      size: "1024x1024", background: "transparent", output_format: "png",
    });
    expect(await readdir(directory)).toEqual(["app-store-screenshots.json"]);
  });

  it("sends a single opted-in image without its original filename or metadata", async () => {
    provider.mockResolvedValueOnce(Response.json({ data: [{ b64_json: image.toString("base64") }] }));
    const photo = await sharp(image).withMetadata().jpeg().toBuffer();
    const reference = new File([Uint8Array.from(photo)], "private-name.jpg");
    const result = await POST(request({ ...options, reference }));
    expect(result.status).toBe(200);
    const [url, init] = provider.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/images/edits");
    const form = init?.body as FormData;
    expect(form.getAll("image[]")).toHaveLength(1);
    const file = form.get("image[]") as File;
    expect(file.name).toBe("reference.png");
    expect((await sharp(await file.arrayBuffer()).metadata()).exif).toBeUndefined();
    expect(form.has("approval")).toBe(false);
  });

  it("bounds and validates the response, redacts upstream failures and never retries a billable request", async () => {
    for (const reply of [
      new Response("private prompt", { status: 401 }),
      new Response("private prompt", { status: 429 }),
      new Response("private prompt", { status: 500 }),
      Response.json({ data: [{ b64_json: Buffer.from("private prompt").toString("base64") }] }),
      Response.json({ data: [] }),
      new Response(new Uint8Array(12 * 1024 * 1024 + 1)),
    ]) {
      provider.mockResolvedValueOnce(reply);
      const response = await POST(request());
      expect(response.ok).toBe(false);
      expect(await response.text()).not.toMatch(/private prompt|unit-test-only/);
    }
    provider.mockRejectedValueOnce(new Error("unit-test-only"));
    const failure = await POST(request());
    expect(failure.status).toBe(502);
    expect(await failure.text()).not.toContain("unit-test-only");
    expect(provider).toHaveBeenCalledTimes(7);
  });
});
