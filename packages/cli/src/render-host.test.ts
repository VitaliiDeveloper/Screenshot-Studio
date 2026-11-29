// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { projectRevision } from "@screenshot-studio/core/storage";
import { isLoopbackHost, RENDER_PAGE_SCRIPT_PATH, renderDocument, type RenderInput } from "./render-host.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function projectFile(name = "Render"): Promise<{ path: string; revision: string }> {
  const root = await mkdtemp(join(tmpdir(), "render-host-"));
  temporaryRoots.push(root);
  const path = join(root, "app-store-screenshots.json");
  const bytes = `${JSON.stringify({
    meta: { name, schemaVersion: 1 },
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
  })}\n`;
  await writeFile(path, bytes, "utf8");
  return { path, revision: projectRevision(bytes) };
}

function renderRequest(query: Record<string, string>, host = "127.0.0.1:3000"): Request {
  return new Request(`http://${host}/render?${new URLSearchParams(query)}`, { headers: { host } });
}

async function renderError(response: Response): Promise<string | undefined> {
  return /data-render-error="([^"]+)"/.exec(await response.text())?.[1];
}

function renderInput(html: string): RenderInput {
  const json = /<script type="application\/json" id="render-input">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (json === undefined) throw new Error("render input missing");
  return JSON.parse(json) as RenderInput;
}

describe("renderDocument", () => {
  it("serves the exact requested project revision to the shared render page", async () => {
    const project = await projectFile();

    const response = await renderDocument(renderRequest({
      project: project.path,
      screen: "hero",
      revision: project.revision,
    }));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/html/);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain(`<script src="${RENDER_PAGE_SCRIPT_PATH}"></script>`);
    expect(html).toContain("data-render-stage");
    const input = renderInput(html);
    expect(input.project.meta.name).toBe("Render");
    expect(input.layoutId).toBe("primary");
    expect(input.screenId).toBe("hero");
    expect(input.projectPath).toBe(await realpath(project.path));
  });

  it("fails fast instead of rendering a different on-disk revision", async () => {
    const project = await projectFile();

    const response = await renderDocument(renderRequest({ project: project.path, revision: "0".repeat(64) }));

    expect(await renderError(response)).toBe("revision-mismatch");
  });

  it("refuses to read a project for a non-loopback Host", async () => {
    const project = await projectFile();

    const response = await renderDocument(renderRequest({ project: project.path }, "evil.example:3000"));

    expect(response.status).toBe(403);
    expect(await renderError(response)).toBe("non-loopback");
  });

  it("reports a missing project path, unreadable project, and unknown layout", async () => {
    const project = await projectFile();

    expect(await renderError(await renderDocument(renderRequest({})))).toBe("missing-project");
    expect(await renderError(await renderDocument(renderRequest({ project: `${project.path}.missing` }))))
      .toBe("read-failed");
    expect(await renderError(await renderDocument(renderRequest({ project: project.path, layout: "nope" }))))
      .toBe("invalid-layout");
  });

  it("keeps project text from closing the embedded input script", async () => {
    const project = await projectFile("</script><script>window.pwned=1</script>" + String.fromCharCode(0x2028));

    const html = await (await renderDocument(renderRequest({ project: project.path }))).text();

    expect(html).not.toContain("<script>window.pwned");
    expect(renderInput(html).project.meta.name).toBe("</script><script>window.pwned=1</script>" + String.fromCharCode(0x2028));
  });

  it("escapes host error text", async () => {
    const response = await renderDocument(renderRequest({ project: "<img src=x onerror=alert(1)>" }));
    const html = await response.text();

    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });
});

describe("isLoopbackHost", () => {
  it.each(["localhost:3000", "127.0.0.1:41000", "[::1]:3000", "localhost"])("accepts %s", (host) => {
    expect(isLoopbackHost(host)).toBe(true);
  });

  it.each([null, "", "evil.example", "127.0.0.1.evil.example:3000", "localhost.evil.example"])(
    "rejects %s",
    (host) => {
      expect(isLoopbackHost(host)).toBe(false);
    },
  );
});
