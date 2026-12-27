// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isProjectRelativePath } from "@screenshot-studio/core/model";
import { resolveExistingProjectPath } from "@screenshot-studio/core/storage";
import { assertInside } from "./asset-service.js";
import { assertProjectImageBytes, MAX_PROJECT_IMAGE_BYTES } from "./project-image-service.js";

/** Reads a project-relative image that an element will reference, refusing anything the upload path would. */
export async function loadProjectMediaFile(projectPath: string, assetPath: string): Promise<Uint8Array> {
  if (!isProjectRelativePath(assetPath)) {
    throw new Error(`Media path must be project-relative (copy the file into the project first): ${assetPath}`);
  }
  const projectRoot = dirname(await resolveExistingProjectPath(projectPath));
  let target: string;
  try {
    target = await realpath(resolve(projectRoot, assetPath));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    throw new Error(`Media file not found in project: ${assetPath}`, { cause: error });
  }
  assertInside(projectRoot, target, "Media file");
  const file = await stat(target);
  if (!file.isFile()) throw new Error(`Media path is not a file: ${assetPath}`);
  if (file.size > MAX_PROJECT_IMAGE_BYTES) throw new Error(`Media file must be 25 MB or smaller: ${assetPath}`);
  const bytes = await readFile(target);
  await assertProjectImageBytes(bytes);
  return bytes;
}
