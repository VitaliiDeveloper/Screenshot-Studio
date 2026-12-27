// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { parseStoreSpecs, type StoreSpecs } from "@screenshot-studio/core/export";
import { projectMutationLockPath, resolveExistingProjectPath } from "@screenshot-studio/core/storage";
import type { CaptureRequest } from "./capture-arguments.js";
import { resolveMutationLayout } from "./layout-commands.js";
import { loadProjectSnapshot } from "./project-io.js";

/** The project, layout, and raw-copy directory a capture run imports into. */
export interface PreparedTarget {
  projectPath: string;
  storeSpecs: StoreSpecs;
  layoutId: string;
  layoutName: string;
  locales: string[];
  /** `--save-raw`: the canonical publication root, and the directory as the user named it for messages. */
  raw?: { root: string; display: string };
}

/** Resolves links in the longest existing prefix, so a not-yet-created directory compares canonically. */
async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = dirname(path);
    return parent === path ? path : join(await canonicalPath(parent), basename(path));
  }
}

/** `path.relative` compares without case on Windows, where the filesystem does too. */
function isSameOrInside(root: string, path: string): boolean {
  const relation = relative(root, path);
  return relation === "" || (relation !== ".." && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

/**
 * Raw PNGs are user output: they must never land among the project's managed resources. Both sides
 * compare canonically, so a linked `assets` directory or a differently cased path cannot slip past.
 */
async function resolveRawRoot(projectPath: string, directory: string): Promise<string> {
  const root = await canonicalPath(directory);
  const assets = await canonicalPath(join(dirname(projectPath), "assets"));
  const managed = [projectPath, projectMutationLockPath(projectPath)];
  if (managed.some((path) => relative(path, root) === "") || isSameOrInside(assets, root)) {
    throw new Error(`--save-raw must not be the project document, its lock file, or inside project assets: ${directory}`);
  }
  const existing = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (existing && !existing.isDirectory()) throw new Error(`--save-raw ${directory} is not a directory`);
  return root;
}

/** Everything that can fail without a device is checked before the device is touched. */
export async function prepareTarget(request: CaptureRequest, defaultStoreSpecsPath: string): Promise<PreparedTarget> {
  const projectPath = await resolveExistingProjectPath(request.projectPath);
  const storeSpecsPath = request.storeSpecsPath ?? defaultStoreSpecsPath;
  const [storeSpecs, { project }, rawRoot] = await Promise.all([
    readFile(storeSpecsPath, "utf8").then((text) => parseStoreSpecs(JSON.parse(text))),
    loadProjectSnapshot(projectPath),
    request.saveRawDir === undefined ? undefined : resolveRawRoot(projectPath, request.saveRawDir),
  ]);
  const layout = resolveMutationLayout(project, request.layout);
  const locales = [...new Set(layout.screens.map((screen) => screen.locale))].sort();
  return {
    projectPath,
    storeSpecs,
    layoutId: layout.id,
    layoutName: layout.name,
    locales,
    ...(rawRoot !== undefined && request.saveRawDir !== undefined
      ? { raw: { root: rawRoot, display: request.saveRawDir } }
      : {}),
  };
}
