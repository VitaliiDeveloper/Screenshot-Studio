// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { existsSync, readFileSync } from "node:fs";
import { copyFile, cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { packagedDataRoot } from "./data-root.js";

export interface PreparedRenderHost {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cleanup: () => Promise<void>;
}

type ResolvePackageManifest = (name: string, from: string) => string;
type MaterializeSharpRuntime = (destination: string) => Promise<string[]>;

// Not `new URL("..", import.meta.url)`: webpack resolves that as a module when the editor bundles the CLI.
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagedServerEntry = join("apps", "web", "server.js");

/** The separately installed package that carries the editor's standalone host (`runtime/web.zip`). */
export const EDITOR_PACKAGE = "@screenshot-studio/editor";

/** `launch`/`dev` need the editor package, which a slim install of the CLI leaves out. */
export class EditorNotInstalledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EditorNotInstalledError";
  }
}

/** The workspace app that hosts the editor in a source checkout. The CLI starts it; it never imports it. */
export const WEB_WORKSPACE_PACKAGE = "@screenshot-studio/web";

/**
 * The editor app of the source checkout this CLI runs from, or undefined outside one. The CLI is a
 * dependency of that app, so it cannot resolve the app as a package; it finds it at its fixed
 * workspace location and accepts it only by manifest name. A packaged CLI carries its own runtime and
 * never looks, so nothing beside an installed package can stand in for the version-matched editor.
 */
export function findWorkspaceEditor(cliPackageRoot: string = packageRoot): string | undefined {
  if (existsSync(join(cliPackageRoot, "runtime", "render-page.js"))) return undefined;
  const webDir = resolve(cliPackageRoot, "..", "..", "apps", "web");
  let manifest: { name?: unknown };
  try {
    manifest = JSON.parse(readFileSync(join(webDir, "package.json"), "utf8")) as { name?: unknown };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
  return manifest.name === WEB_WORKSPACE_PACKAGE ? webDir : undefined;
}

export interface EditorHostLookup {
  /** The CLI package root: its manifest gives the version the editor must match. */
  cliPackageRoot?: string;
  /** The editor's package.json path as Node would resolve it from the CLI, or undefined when absent. */
  resolveEditorManifest?: (from: string) => string | undefined;
  /** The source checkout's editor app directory, whose Next dev server replaces a packaged archive. */
  findWorkspaceEditor?: (cliPackageRoot: string) => string | undefined;
}

export type EditorHost = { kind: "archive"; archivePath: string } | { kind: "source"; webDir: string };

function resolveInstalledEditorManifest(from: string): string | undefined {
  try {
    // Computed specifier: webpack must not try to resolve the optional package when the editor bundles the CLI.
    return createRequire(from).resolve([EDITOR_PACKAGE, "package.json"].join("/"));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "MODULE_NOT_FOUND" || code === "ERR_PACKAGE_PATH_NOT_EXPORTED") return undefined;
    throw error;
  }
}

function readManifestVersion(manifestPath: string): string {
  return (JSON.parse(readFileSync(manifestPath, "utf8")) as { version?: string }).version ?? "unknown";
}

/**
 * Find the editor host. The editor package must be the CLI's exact version: its archive is built from
 * the same commit, and the CLI starts it with an environment contract that is not versioned on its own.
 */
export function resolveEditorHost({
  cliPackageRoot = packageRoot,
  resolveEditorManifest = resolveInstalledEditorManifest,
  findWorkspaceEditor: findWorkspace = findWorkspaceEditor,
}: EditorHostLookup = {}): EditorHost {
  // Checked first: pnpm's bin shims put the workspace's hoisted packages, the archive-less editor
  // workspace package among them, on NODE_PATH.
  const webDir = findWorkspace(cliPackageRoot);
  if (webDir) return { kind: "source", webDir };
  const cliManifest = join(cliPackageRoot, "package.json");
  const cliVersion = readManifestVersion(cliManifest);
  const install = `npm install --global ${EDITOR_PACKAGE}@${cliVersion}`;
  const editorManifest = resolveEditorManifest(cliManifest);
  if (editorManifest) {
    const editorVersion = readManifestVersion(editorManifest);
    if (editorVersion !== cliVersion) {
      throw new EditorNotInstalledError(
        `${EDITOR_PACKAGE} ${editorVersion} does not match @screenshot-studio/cli ${cliVersion}. `
          + `Install the matching editor: ${install}`,
      );
    }
    const archivePath = join(dirname(editorManifest), "runtime", "web.zip");
    if (!existsSync(archivePath)) {
      throw new EditorNotInstalledError(`${EDITOR_PACKAGE} is missing runtime/web.zip. Reinstall it: ${install}`);
    }
    return { kind: "archive", archivePath };
  }
  throw new EditorNotInstalledError(
    "The visual editor is optional. Start a CLI project with screenshots init --dir ./screenshot-studio.\n"
      + "For agent and MCP setup, run screenshots --help.\n"
      + `Install the editor with: ${install}`,
  );
}
const packageLinksManifest = ".screenshot-studio-links.json";

interface PackageLink {
  path: string;
  target: string;
  type: "directory" | "file";
}

function resolvePackageManifest(name: string, from: string): string {
  const require = createRequire(from);
  try {
    return require.resolve(`${name}/package.json`);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ERR_PACKAGE_PATH_NOT_EXPORTED" && code !== "MODULE_NOT_FOUND") throw error;
  }
  let cursor = dirname(from);
  while (true) {
    for (const base of [cursor, join(cursor, "node_modules")]) {
      const candidate = join(base, ...name.split("/"), "package.json");
      if (existsSync(candidate)) {
        const manifest = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string };
        if (manifest.name === name) return candidate;
      }
    }
    const parent = resolve(cursor, "..");
    if (parent === cursor) break;
    cursor = parent;
  }
  throw new Error(`Could not resolve package manifest for ${name}`);
}

/** Materialize the current machine's installed Sharp packages into the OS-neutral web host. */
export async function materializeSharpRuntime(
  destination: string,
  resolveManifest: ResolvePackageManifest = resolvePackageManifest,
): Promise<string[]> {
  const sharpManifestPath = await realpath(resolveManifest("sharp", fileURLToPath(import.meta.url)));
  const manifest = JSON.parse(await readFile(sharpManifestPath, "utf8")) as {
    dependencies?: Record<string, string>;
    optionalDependencies?: Record<string, string>;
  };
  const required = Object.keys(manifest.dependencies ?? {});
  const optional = new Set(Object.keys(manifest.optionalDependencies ?? {}));
  const packageNames = ["sharp", ...required, ...optional].sort();
  const copied: string[] = [];

  for (const name of packageNames) {
    let manifestPath: string;
    try {
      manifestPath = name === "sharp"
        ? sharpManifestPath
        : resolveManifest(name, sharpManifestPath);
      manifestPath = await realpath(manifestPath);
    } catch (error) {
      if (optional.has(name)) continue;
      throw error;
    }
    const target = join(destination, "node_modules", ...name.split("/"));
    await mkdir(dirname(target), { recursive: true });
    await rm(target, { recursive: true, force: true });
    await cp(dirname(manifestPath), target, { recursive: true, dereference: true });
    copied.push(name);
  }
  return copied;
}

function isWithin(root: string, target: string): boolean {
  const path = relative(root, target);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/** Extract the trusted build-time standalone host without accepting archive path traversal. */
export async function extractWebArchive(archivePath: string, destination: string): Promise<void> {
  const archive = await JSZip.loadAsync(await readFile(archivePath));
  for (const entry of Object.values(archive.files)) {
    const originalName = entry.unsafeOriginalName ?? entry.name;
    if (
      !isWithin(destination, resolve(destination, originalName))
      || !isWithin(destination, resolve(destination, entry.name))
    ) {
      throw new Error(`Unsafe packaged render-host path "${originalName}"`);
    }
  }
  const manifestEntry = archive.file(packageLinksManifest);
  const manifest = manifestEntry
    ? JSON.parse(await manifestEntry.async("string")) as { version?: unknown; links?: unknown }
    : { version: 1, links: [] };
  if (manifest.version !== 1 || !Array.isArray(manifest.links)) {
    throw new Error("Invalid packaged render-host link manifest");
  }
  const links = manifest.links as PackageLink[];
  for (const entry of Object.values(archive.files)) {
    if (entry.name === packageLinksManifest) continue;
    const target = resolve(destination, entry.name);
    if (entry.dir) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, await entry.async("nodebuffer"));
  }
  for (const link of links) {
    if (
      !link
      || typeof link.path !== "string"
      || typeof link.target !== "string"
      || (link.type !== "directory" && link.type !== "file")
    ) {
      throw new Error("Invalid packaged render-host link entry");
    }
    const linkPath = resolve(destination, link.path);
    const targetPath = resolve(destination, link.target);
    if (!isWithin(destination, linkPath) || !isWithin(destination, targetPath)) {
      throw new Error(`Unsafe packaged render-host link "${link.path}"`);
    }
    const targetStats = await lstat(targetPath);
    if (link.type === "directory" && !targetStats.isDirectory()) {
      throw new Error(`Packaged render-host directory link has a non-directory target "${link.path}"`);
    }
    if (link.type === "file" && !targetStats.isFile()) {
      throw new Error(`Packaged render-host file link has a non-file target "${link.path}"`);
    }
    await mkdir(dirname(linkPath), { recursive: true });
    if (link.type === "file") {
      await copyFile(targetPath, linkPath);
    } else {
      await symlink(
        process.platform === "win32" ? targetPath : relative(dirname(linkPath), targetPath),
        linkPath,
        process.platform === "win32" ? "junction" : "dir",
      );
    }
  }
}

export async function preparePackagedRenderHost(
  port: number,
  archivePath: string,
  materialize: MaterializeSharpRuntime = materializeSharpRuntime,
): Promise<PreparedRenderHost> {
  const directory = await mkdtemp(join(tmpdir(), "screenshot-studio-web-"));
  try {
    await extractWebArchive(archivePath, directory);
    await materialize(directory);
    const entry = join(directory, packagedServerEntry);
    if (!existsSync(entry)) throw new Error(`Packaged render host is missing ${packagedServerEntry}`);
    return {
      command: process.execPath,
      args: [entry],
      cwd: dirname(entry),
      env: {
        NODE_ENV: "production",
        PORT: String(port),
        HOSTNAME: "127.0.0.1",
        SCREENSHOT_STUDIO_DATA_ROOT: packagedDataRoot(process.env, process.platform, homedir()),
      },
      cleanup: () => rm(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

export async function prepareRenderHost(port: number, lookup?: EditorHostLookup): Promise<PreparedRenderHost> {
  const editor = resolveEditorHost(lookup);
  if (editor.kind === "archive") {
    return preparePackagedRenderHost(port, editor.archivePath);
  }
  // Run Next directly: a pnpm wrapper can exit on SIGTERM without forwarding it, orphaning the dev
  // server (which holds Next's per-app dev lock) and the stderr pipe that stop() waits to drain.
  // A literal would make webpack bundle Next's own CLI into the editor server.
  const nextBin = ["next", "dist", "bin", "next"].join("/");
  const nextCli = createRequire(join(editor.webDir, "package.json")).resolve(nextBin);
  return {
    command: process.execPath,
    args: [nextCli, "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)],
    cwd: editor.webDir,
    env: { NODE_ENV: "development" },
    cleanup: async () => undefined,
  };
}
