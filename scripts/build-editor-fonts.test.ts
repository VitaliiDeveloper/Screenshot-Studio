// SPDX-License-Identifier: Apache-2.0
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { startRenderHost } from "../packages/cli/src/render-host-server.js";
import type { RunningServer } from "../packages/cli/src/server.js";
import { FONT_RESPONSE_HEADERS, prerenderedBuiltInFontCopies } from "./build-editor-fonts.mjs";

const FONTS = { "studio-regular-v1.ttf": "ttf bytes", "studio-bold-v1.woff2": "woff2 bytes" } as const;
const roots: string[] = [];
let cliHost: RunningServer;
let layout: { tracingRoot: string; fontsDirectory: string; standaloneRoot: string; routeOutput: string };

beforeAll(async () => {
  layout = await fixture();
  // The CLI's own /render host over the same font directory, as `screenshots export` starts it.
  cliHost = await startRenderHost(undefined, { loadScript: async () => "", fontsDir: layout.fontsDirectory });
});

afterAll(async () => {
  await cliHost.stop();
  await rm(layout.tracingRoot, { recursive: true, force: true });
});

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A tracing root with a shared font directory and a standalone build whose route output Next wrote. */
async function fixture() {
  const tracingRoot = await mkdtemp(join(tmpdir(), "build-editor-fonts-"));
  const fontsDirectory = join(tracingRoot, "packages", "core", "assets", "fonts");
  const standaloneRoot = join(tracingRoot, "apps", "web", ".next", "standalone");
  const routeOutput = join(standaloneRoot, "apps", "web", ".next", "server", "app", "fonts");
  await mkdir(fontsDirectory, { recursive: true });
  await mkdir(routeOutput, { recursive: true });
  await writeFile(join(fontsDirectory, "OFL.txt"), "license");
  await writeFile(join(fontsDirectory, "README.md"), "provenance");
  for (const [file, bytes] of Object.entries(FONTS)) {
    await writeFile(join(fontsDirectory, file), bytes);
  }
  return { tracingRoot, fontsDirectory, standaloneRoot, routeOutput };
}

/** Write route output the way `next build` does, from the headers the CLI render host sends. */
async function prerender(routeOutput: string, baseUrl: string, override: Record<string, unknown> = {}) {
  for (const [file, bytes] of Object.entries(FONTS)) {
    const response = await fetch(`${baseUrl}/fonts/${file}`);
    const headers = { ...Object.fromEntries(response.headers), "x-next-cache-tags": `_N_T_/fonts/${file}` };
    await writeFile(join(routeOutput, `${file}.body`), bytes);
    await writeFile(join(routeOutput, `${file}.meta`), JSON.stringify({ status: response.status, headers, ...override }));
  }
}

describe("prerendered built-in font copies", () => {
  it("names each traced font copy once every prerendered response matches the CLI render host", async () => {
    await prerender(layout.routeOutput, cliHost.url);

    const copies = await prerenderedBuiltInFontCopies(layout);

    expect([...copies].sort()).toEqual([
      "packages/core/assets/fonts/studio-bold-v1.woff2",
      "packages/core/assets/fonts/studio-regular-v1.ttf",
    ]);
  });

  it("refuses a font the build did not prerender", async () => {
    const own = await fixture();
    roots.push(own.tracingRoot);

    await expect(prerenderedBuiltInFontCopies(own)).rejects.toThrow("no prerendered /fonts/studio-bold-v1.woff2");
  });

  it.each(FONT_RESPONSE_HEADERS)("refuses a prerendered %s that differs from the CLI render host", async (header) => {
    const own = await fixture();
    roots.push(own.tracingRoot);
    await prerender(own.routeOutput, cliHost.url);
    const meta = join(own.routeOutput, "studio-regular-v1.ttf.meta");
    await writeFile(meta, JSON.stringify({ status: 200, headers: { ...Object.fromEntries((await fetch(`${cliHost.url}/fonts/studio-regular-v1.ttf`)).headers), [header]: "drifted" } }));

    await expect(prerenderedBuiltInFontCopies(own)).rejects.toThrow(`${header}: drifted`);
  });

  it("refuses prerendered bytes or a status that differ from the shared font", async () => {
    const own = await fixture();
    roots.push(own.tracingRoot);
    await prerender(own.routeOutput, cliHost.url);
    await writeFile(join(own.routeOutput, "studio-bold-v1.woff2.body"), "stale bytes");

    await expect(prerenderedBuiltInFontCopies(own)).rejects.toThrow("/fonts/studio-bold-v1.woff2 differs");

    await prerender(own.routeOutput, cliHost.url, { status: 404 });
    await expect(prerenderedBuiltInFontCopies(own)).rejects.toThrow("status 404");
  });

  it("refuses a font directory outside the tracing root", async () => {
    await expect(prerenderedBuiltInFontCopies({ ...layout, tracingRoot: join(layout.tracingRoot, "apps") }))
      .rejects.toThrow("outside the tracing root");
  });
});
