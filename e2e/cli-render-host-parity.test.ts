// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { cp, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseProjectJson } from "@screenshot-studio/core/model";
import { startWebServer, type RunningServer } from "@screenshot-studio/cli/server";
import { startRenderHost } from "@screenshot-studio/cli/render-host-server";
import {
  collectRenderedLayoutIssues,
  createRenderBrowserSession,
  type RenderBrowserSession,
} from "@screenshot-studio/cli/render-driver";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";

/**
 * `screenshots export` and `check --render` use the CLI's own render host, while editor export uses
 * the Next host. Both must produce the same pixels and the same rendered Issues for every fixture.
 */
const repoRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const storeSpecsPath = resolve(repoRoot, "store-specs.json");

let editorHost: RunningServer;
let cliHost: RunningServer;
let session: RenderBrowserSession;
let workspace: string;
const projects: string[] = [];

beforeAll(async () => {
  workspace = await makeTempRoot("cli-render-host-parity-");
  const regressions = (await readdir(resolve(repoRoot, "fixtures/regressions"))).map((name) => `regressions/${name}`);
  for (const fixture of ["sample", "publishing", ...regressions]) {
    const directory = join(workspace, fixture.replace("/", "-"));
    await cp(resolve(repoRoot, "fixtures", fixture), directory, { recursive: true });
    projects.push(join(directory, "app-store-screenshots.json"));
  }
  [editorHost, cliHost] = await Promise.all([
    startWebServer(undefined, { storeSpecsPath }),
    startRenderHost(),
  ]);
  session = await createRenderBrowserSession();
}, 240_000);

afterAll(async () => {
  await session?.close();
  await Promise.all([editorHost?.stop(), cliHost?.stop()]);
  await removeTempRoots();
});

describe("CLI render host parity", () => {
  it("renders every fixture screen pixel-identically to the editor host", async () => {
    let compared = 0;
    for (const projectPath of projects) {
      const project = parseProjectJson(await readFile(projectPath, "utf8"));
      for (const layout of project.layouts) {
        for (const screen of layout.screens) {
          const options = { projectPath, layoutId: layout.id, screenId: screen.id, pixelRatio: 1, timeoutMs: 120_000 };
          const editor = PNG.sync.read(await session.renderScreenToPng({ ...options, baseUrl: editorHost.url }));
          const cli = PNG.sync.read(await session.renderScreenToPng({ ...options, baseUrl: cliHost.url }));
          const label = `${projectPath} ${layout.id}/${screen.id}`;
          expect([cli.width, cli.height], label).toEqual([editor.width, editor.height]);
          expect(pixelmatch(editor.data, cli.data, null, editor.width, editor.height, { threshold: 0 }), label).toBe(0);
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(10);
  }, 600_000);

  it("reports the same rendered Issues as the editor host", async () => {
    for (const projectPath of projects) {
      const project = parseProjectJson(await readFile(projectPath, "utf8"));
      const options = { projectPath, layoutId: project.preferredExportLayoutId, timeoutMs: 120_000 };
      const [editor, cli] = await Promise.all([
        collectRenderedLayoutIssues({ ...options, baseUrl: editorHost.url }),
        collectRenderedLayoutIssues({ ...options, baseUrl: cliHost.url }),
      ]);
      expect(cli, projectPath).toEqual(editor);
    }
  }, 600_000);
});
