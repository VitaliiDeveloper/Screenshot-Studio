// SPDX-License-Identifier: Apache-2.0
import { request as httpRequest } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildRenderPage } from "./render-page-build.mjs";
import { loadRenderPageScript, startRenderHost } from "./render-host-server.js";
import type { RunningServer } from "./server.js";

const roots: string[] = [];
const servers: RunningServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(): Promise<{ projectPath: string; fontsDir: string }> {
  const root = await mkdtemp(join(tmpdir(), "render-host-server-"));
  roots.push(root);
  const projectPath = join(root, "project", "app-store-screenshots.json");
  await mkdir(join(root, "project", "assets"), { recursive: true });
  await writeFile(projectPath, `${JSON.stringify({
    meta: { name: "Host", schemaVersion: 1 },
    fonts: [],
    preferredExportLayoutId: "primary",
    layouts: [{
      id: "primary",
      name: "Primary",
      mode: "isolated",
      screens: [{
        id: "hero",
        name: "Hero",
        platform: "apple",
        device: "iphone",
        locale: "en",
        direction: "ltr",
        artboard: { width: 660, height: 1434 },
        background: { type: "solid", color: "#111111" },
        elements: [],
      }],
    }],
  })}\n`);
  await writeFile(join(root, "project", "assets", "shot.png"), "png-bytes");
  await writeFile(join(root, "secret.png"), "outside");
  const fontsDir = join(root, "fonts");
  await mkdir(join(fontsDir, "ui"), { recursive: true });
  await writeFile(join(fontsDir, "studio-sans-v1.ttf"), "font-bytes");
  await writeFile(join(fontsDir, "ui", "private-v1.ttf"), "ui-font");
  await writeFile(join(fontsDir, "OFL.txt"), "license");
  return { projectPath, fontsDir };
}

async function start(fontsDir: string): Promise<RunningServer> {
  const server = await startRenderHost(undefined, { loadScript: async () => "/* render page */", fontsDir });
  servers.push(server);
  return server;
}

/** node:http instead of fetch, because fetch cannot send an arbitrary Host header. */
function get(url: string, host?: string, method = "GET"): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = httpRequest({
      hostname: "127.0.0.1",
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method,
      headers: host === undefined ? {} : { host },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers as Record<string, string>,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    request.on("error", reject);
    request.end();
  });
}

describe("startRenderHost", () => {
  it("serves the render document and the shared page script on loopback", async () => {
    const { projectPath, fontsDir } = await fixture();
    const server = await start(fontsDir);

    expect(server.url).toMatch(/^http:\/\/localhost:\d+$/);
    const document = await get(`${server.url}/render?${new URLSearchParams({ project: projectPath })}`, "localhost");
    expect(document.status).toBe(200);
    expect(document.body).toContain('<script src="/render-page.js"></script>');
    const script = await get(`${server.url}/render-page.js`, "localhost");
    expect(script.status).toBe(200);
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(script.body).toBe("/* render page */");
  });

  it("serves project assets with containment and the private cache policy", async () => {
    const { projectPath, fontsDir } = await fixture();
    const server = await start(fontsDir);
    const asset = (path: string) => `${server.url}/api/asset?${new URLSearchParams({ project: projectPath, path })}`;

    const shot = await get(asset("assets/shot.png"), "localhost");
    expect(shot.status).toBe(200);
    expect(shot.headers["content-type"]).toBe("image/png");
    expect(shot.headers["cache-control"]).toBe("private, no-store");
    expect(shot.body).toBe("png-bytes");
    expect((await get(asset("../../secret.png"), "localhost")).status).toBe(400);
    expect((await get(`${server.url}/api/asset?${new URLSearchParams({ path: "assets/shot.png" })}`, "localhost")).status)
      .toBe(400);
  });

  it("answers an asset path the filesystem cannot name as a client error, not a 500", async () => {
    const { projectPath, fontsDir } = await fixture();
    const server = await start(fontsDir);
    const asset = (project: string, path: string) => `${server.url}/api/asset?${new URLSearchParams({ project, path })}`;

    // A segment past the 255-byte name limit: ENAMETOOLONG on Linux and macOS, ENOENT on Windows.
    const tooLong = await get(asset(projectPath, `assets/${"a".repeat(1_000)}.png`), "localhost");
    expect([tooLong.status, JSON.parse(tooLong.body)]).toEqual([404, { error: "not found" }]);
    const longProject = await get(asset(join(projectPath, "..", `${"p".repeat(1_000)}.json`), "assets/shot.png"), "localhost");
    expect([longProject.status, JSON.parse(longProject.body)]).toEqual([404, { error: "project not found" }]);
    for (const [project, path] of [[projectPath, "assets/shot\0.png"], [`${projectPath}\0`, "assets/shot.png"]]) {
      const nul = await get(asset(project!, path!), "localhost");
      expect([nul.status, JSON.parse(nul.body)]).toEqual([400, { error: "invalid path" }]);
      expect(nul.headers["cache-control"]).toBe("private, no-store");
    }
  });

  it("serves only top-level built-in font files", async () => {
    const { fontsDir } = await fixture();
    const server = await start(fontsDir);

    const font = await get(`${server.url}/fonts/studio-sans-v1.ttf`, "localhost");
    expect(font.status).toBe(200);
    expect(font.headers["content-type"]).toBe("font/ttf");
    expect(font.body).toBe("font-bytes");
    expect((await get(`${server.url}/fonts/ui/private-v1.ttf`, "localhost")).status).toBe(404);
    expect((await get(`${server.url}/fonts/OFL.txt`, "localhost")).status).toBe(404);
    expect((await get(`${server.url}/fonts/missing-v1.woff2`, "localhost")).status).toBe(404);
  });

  it("rejects a foreign or missing Host, unknown paths, and non-GET methods", async () => {
    const { projectPath, fontsDir } = await fixture();
    const server = await start(fontsDir);
    const assetUrl = `${server.url}/api/asset?${new URLSearchParams({ project: projectPath, path: "assets/shot.png" })}`;

    expect((await get(assetUrl, "evil.example")).status).toBe(403);
    expect((await get(`${server.url}/render-page.js`, "evil.example")).status).toBe(403);
    expect((await get(`${server.url}/editor`, "localhost")).status).toBe(404);
    expect((await get(`${server.url}/render-page.js`, "localhost", "POST")).status).toBe(405);
    const head = await get(`${server.url}/render-page.js`, "localhost", "HEAD");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("stops listening when stopped", async () => {
    const { fontsDir } = await fixture();
    const server = await startRenderHost(undefined, { loadScript: async () => "", fontsDir });

    await server.stop();

    await expect(get(`${server.url}/render-page.js`, "localhost")).rejects.toThrow();
  });
});

describe("loadRenderPageScript", () => {
  it("builds the same bundle the editor serves when run from a source checkout", async () => {
    const [script, build] = await Promise.all([loadRenderPageScript(), buildRenderPage()]);

    expect(script).toBe(build.code);
  }, 60_000);
});
