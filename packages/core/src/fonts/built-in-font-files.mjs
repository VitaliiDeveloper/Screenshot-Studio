// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
/* global Response -- Node 18+ provides the Fetch API Response. */
import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The one place that knows where the built-in renderer fonts live and how a host serves them. The
 * editor's `/fonts/[file]` route, the CLI render host, and `pnpm build:cli-package` all resolve the
 * bytes through this module, so every `/render` host serves identical files at identical URLs.
 * Plain JavaScript with a declaration file because the packaging script runs under bare Node, not
 * a TypeScript loader.
 * Node-only: browser code reaches these files through `built-in-fonts.css` URLs, never this module.
 */

/** URL path every host serves the built-in font files under; `built-in-fonts.css` names it. */
export const BUILT_IN_FONT_URL_PREFIX = "/fonts/";

// Not `new URL("…", import.meta.url)`: webpack would resolve the directory as an asset module when
// the editor bundles this file. In a bundle that moves this file (the packaged CLI), the path no
// longer points at the checkout, so such a host serves the copy it staged instead.
/** Package-owned directory holding the font files, their OFL licenses, and the provenance README. */
export const BUILT_IN_FONTS_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), "../../assets/fonts");

const FONT_FILE = /^[a-z0-9-]+\.(ttf|woff2)$/;
const DISTRIBUTION_FILE = /^(?:[a-z0-9-]+\.(?:ttf|woff2)|OFL(?:-[A-Za-z]+)?\.txt|README\.md)$/;
const CONTENT_TYPES = Object.freeze({ ttf: "font/ttf", woff2: "font/woff2" });

/**
 * Error codes that mean no such font exists: the file or a path segment is missing, or the name is
 * longer than the file system allows (ENAMETOOLONG) or one it rejects outright (EINVAL), which a
 * well-formed request name can still be. Permission, I/O, and descriptor errors are real failures.
 */
const NOT_FOUND_CODES = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "EINVAL"]);

/**
 * The media type of a servable built-in font file name, or `undefined` for any other name. Only a
 * flat versioned `.ttf` or `.woff2` name qualifies, so no request can name a subdirectory, a
 * license, or a path outside the font directory.
 *
 * @param {string} name
 * @returns {"font/ttf" | "font/woff2" | undefined}
 */
export function builtInFontContentType(name) {
  const match = FONT_FILE.exec(name);
  return match ? CONTENT_TYPES[/** @type {"ttf" | "woff2"} */ (match[1])] : undefined;
}

/**
 * Read one built-in font file by name.
 *
 * @param {string} name a flat file name such as `screenshot-studio-sans-regular-v1.ttf`
 * @param {string} [directory] the font directory; defaults to {@link BUILT_IN_FONTS_DIRECTORY}
 * @returns {Promise<{ bytes: Buffer, contentType: "font/ttf" | "font/woff2" } | undefined>}
 *   the exact bytes, or `undefined` when the name is not a servable font file or does not exist
 */
export async function readBuiltInFont(name, directory = BUILT_IN_FONTS_DIRECTORY) {
  const contentType = builtInFontContentType(name);
  if (!contentType) return undefined;
  const path = join(directory, name);
  try {
    if (!(await stat(path)).isFile()) return undefined;
    return { bytes: await readFile(path), contentType };
  } catch (error) {
    // A missing font, or a name the file system cannot hold, is "not found"; any other read
    // failure surfaces as the server error it is.
    if (NOT_FOUND_CODES.has(/** @type {NodeJS.ErrnoException} */ (error).code ?? "")) return undefined;
    throw error;
  }
}

/**
 * One built-in font file as the `/fonts/<file>` response, or a plain-text 404. Every `/render` host
 * answers with this function (the editor through its `/fonts/[file]` route, the CLI through its
 * render host), so they serve the same bytes with the same headers.
 *
 * @param {string} name the path segment after {@link BUILT_IN_FONT_URL_PREFIX}
 * @param {string} [directory] the font directory; defaults to {@link BUILT_IN_FONTS_DIRECTORY}
 * @returns {Promise<Response>}
 */
export async function builtInFontResponse(name, directory = BUILT_IN_FONTS_DIRECTORY) {
  const font = await readBuiltInFont(name, directory);
  if (!font) {
    return new Response("not found", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(new Uint8Array(font.bytes), {
    headers: { "content-type": font.contentType, "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

/**
 * Every file a distribution of the built-in fonts carries: the font files, each family's OFL
 * license, and the provenance README. Sorted, so packaging output is deterministic.
 *
 * @param {string} [directory] the font directory; defaults to {@link BUILT_IN_FONTS_DIRECTORY}
 * @returns {Promise<string[]>} flat file names inside `directory`
 */
export async function builtInFontDistributionFiles(directory = BUILT_IN_FONTS_DIRECTORY) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && DISTRIBUTION_FILE.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}
