// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EditorNotInstalledError,
  findWorkspaceEditor,
  prepareRenderHost,
  resolveEditorHost,
} from "./packaged-render-host.js";

describe("prepareRenderHost", () => {
  // A pnpm wrapper may exit on SIGTERM without forwarding it, orphaning the dev server and hanging stop().
  // Binding all interfaces would let a LAN client spoof `Host: localhost` past the loopback guard.
  it("runs the source Next dev host directly with Node on loopback only", async () => {
    const host = await prepareRenderHost(4321);
    expect(host.cwd).toMatch(/apps[\\/]web$/);
    expect(host.command).toBe(process.execPath);
    expect(host.args[0]).toMatch(/next[\\/]dist[\\/]bin[\\/]next$/);
    expect(host.args.slice(1)).toEqual(["dev", "--webpack", "--hostname", "127.0.0.1", "--port", "4321"]);
  });
});

describe("resolveEditorHost", () => {
  let directory: string;
  let cliPackageRoot: string;
  let editorRoot: string;
  const packaged = () => undefined;

  function writeManifest(root: string, name: string, version: string) {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name, version }));
  }

  beforeEach(() => {
    // Node resolution returns real paths; on macOS the temp folder is a symlink (/var -> /private/var).
    directory = realpathSync(mkdtempSync(join(tmpdir(), "editor-host-")));
    cliPackageRoot = join(directory, "node_modules", "@screenshot-studio", "cli");
    editorRoot = join(directory, "node_modules", "@screenshot-studio", "editor");
    writeManifest(cliPackageRoot, "@screenshot-studio/cli", "1.2.3");
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("finds the editor package installed beside the CLI through Node resolution", () => {
    writeManifest(editorRoot, "@screenshot-studio/editor", "1.2.3");
    mkdirSync(join(editorRoot, "runtime"));
    writeFileSync(join(editorRoot, "runtime", "web.zip"), "");
    expect(resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: packaged })).toEqual({
      kind: "archive",
      archivePath: join(editorRoot, "runtime", "web.zip"),
    });
  });

  it("refuses an editor built for another CLI version and names the matching install", () => {
    writeManifest(editorRoot, "@screenshot-studio/editor", "1.2.2");
    expect(() => resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: packaged })).toThrow(EditorNotInstalledError);
    expect(() => resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: packaged })).toThrow(
      "@screenshot-studio/editor 1.2.2 does not match @screenshot-studio/cli 1.2.3. "
        + "Install the matching editor: npm install --global @screenshot-studio/editor@1.2.3",
    );
  });

  it("reports an editor package without its archive", () => {
    writeManifest(editorRoot, "@screenshot-studio/editor", "1.2.3");
    expect(() => resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: packaged })).toThrow(/missing runtime\/web\.zip/);
  });

  it("names the install command when a packaged CLI has no editor", () => {
    // Injected: pnpm's bin shims can expose the workspace's own editor package through NODE_PATH.
    const resolveEditorManifest = () => undefined;
    expect(() => resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: packaged, resolveEditorManifest })).toThrow(
      "Install it with: npm install --global @screenshot-studio/editor@1.2.3",
    );
  });

  it("runs a source checkout's dev server even when an editor package resolves", () => {
    writeManifest(editorRoot, "@screenshot-studio/editor", "1.2.3");
    const webDir = join(directory, "apps", "web");
    expect(resolveEditorHost({ cliPackageRoot, findWorkspaceEditor: () => webDir })).toEqual({ kind: "source", webDir });
  });
});

describe("findWorkspaceEditor", () => {
  let directory: string;

  function writeManifest(root: string, name: string) {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name, version: "1.2.3" }));
  }

  beforeEach(() => {
    directory = realpathSync(mkdtempSync(join(tmpdir(), "workspace-editor-")));
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("finds the editor app of the source checkout the CLI runs from", () => {
    const cliPackageRoot = join(directory, "packages", "cli");
    writeManifest(cliPackageRoot, "@screenshot-studio/cli");
    writeManifest(join(directory, "apps", "web"), "@screenshot-studio/web");
    expect(findWorkspaceEditor(cliPackageRoot)).toBe(join(directory, "apps", "web"));
  });

  it("finds the real checkout's editor app by default", () => {
    expect(findWorkspaceEditor()).toMatch(/apps[\\/]web$/);
  });

  it("ignores a directory at the workspace location that is not the editor app", () => {
    const cliPackageRoot = join(directory, "packages", "cli");
    writeManifest(cliPackageRoot, "@screenshot-studio/cli");
    writeManifest(join(directory, "apps", "web"), "some-other-web-app");
    expect(findWorkspaceEditor(cliPackageRoot)).toBeUndefined();
  });

  it("reports no checkout when nothing sits at the workspace location", () => {
    const cliPackageRoot = join(directory, "packages", "cli");
    writeManifest(cliPackageRoot, "@screenshot-studio/cli");
    expect(findWorkspaceEditor(cliPackageRoot)).toBeUndefined();
  });

  // An installed CLI's "../../apps/web" lands inside node_modules, where any package could put one.
  it("never treats a packaged CLI as a source checkout", () => {
    const cliPackageRoot = join(directory, "node_modules", "@screenshot-studio", "cli");
    writeManifest(cliPackageRoot, "@screenshot-studio/cli");
    mkdirSync(join(cliPackageRoot, "runtime"));
    writeFileSync(join(cliPackageRoot, "runtime", "render-page.js"), "");
    writeManifest(join(directory, "node_modules", "apps", "web"), "@screenshot-studio/web");
    expect(findWorkspaceEditor(cliPackageRoot)).toBeUndefined();
  });
});
