// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, posix, relative, sep } from "node:path";
import {
  BUILT_IN_FONTS_DIRECTORY,
  builtInFontContentType,
  builtInFontDistributionFiles,
  builtInFontResponse,
} from "../packages/core/src/fonts/built-in-font-files.mjs";

/** The response headers every `/render` host must send with a built-in font. */
export const FONT_RESPONSE_HEADERS = Object.freeze(["content-type", "cache-control", "x-content-type-options"]);

/**
 * The editor's `/fonts/[file]` route is prerendered: `next build` stores each font response as
 * `.next/server/app/fonts/<file>.body`, with its status and headers in `<file>.meta`, and the
 * standalone host answers from those files. Next's file tracing also copies the shared core font
 * directory into the standalone tree, because the font module names that directory. Nothing in an
 * unpacked host reads that copy (bundled code resolves the directory to the build checkout), so the
 * web archive drops its font files and keeps only the licenses and README beside the route output.
 *
 * Before anything is dropped, every prerendered font must be the response `builtInFontResponse`
 * gives, which is what the CLI render host serves: status 200, the same bytes, and the same
 * {@link FONT_RESPONSE_HEADERS}. A missing or drifted prerender throws, so the archive never loses
 * the only copy of a font or ships a response that differs from CLI export.
 *
 * @param {object} options
 * @param {string} options.standaloneRoot `.next/standalone`, laid out from the tracing root
 * @param {string} options.tracingRoot Next's `outputFileTracingRoot` (the monorepo root)
 * @param {string} [options.appDirectory] the web app inside the tracing root
 * @param {string} [options.fontsDirectory] the shared core font directory
 * @returns {Promise<Set<string>>} standalone-relative `/`-separated paths of the traced font copies
 */
export async function prerenderedBuiltInFontCopies({
  standaloneRoot,
  tracingRoot,
  appDirectory = "apps/web",
  fontsDirectory = BUILT_IN_FONTS_DIRECTORY,
}) {
  const tracedDirectory = relative(tracingRoot, fontsDirectory);
  if (tracedDirectory === "" || tracedDirectory.startsWith("..") || isAbsolute(tracedDirectory)) {
    throw new Error(`Built-in fonts ${fontsDirectory} are outside the tracing root ${tracingRoot}`);
  }
  const routeOutput = join(standaloneRoot, appDirectory, ".next", "server", "app", "fonts");
  const copies = new Set();
  for (const file of await builtInFontDistributionFiles(fontsDirectory)) {
    if (!builtInFontContentType(file)) continue;
    const expected = await builtInFontResponse(file, fontsDirectory);
    let body;
    let meta;
    try {
      body = await readFile(join(routeOutput, `${file}.body`));
      meta = JSON.parse(await readFile(join(routeOutput, `${file}.meta`), "utf8"));
    } catch (error) {
      throw new Error(`The editor build has no prerendered /fonts/${file}`, { cause: error });
    }
    if (meta.status !== expected.status) {
      throw new Error(`Prerendered /fonts/${file} has status ${meta.status}, expected ${expected.status}`);
    }
    if (!body.equals(Buffer.from(await expected.arrayBuffer()))) {
      throw new Error(`Prerendered /fonts/${file} differs from the shared font file`);
    }
    for (const header of FONT_RESPONSE_HEADERS) {
      if (meta.headers?.[header] !== expected.headers.get(header)) {
        throw new Error(
          `Prerendered /fonts/${file} sends ${header}: ${meta.headers?.[header]}, the CLI render host sends ${expected.headers.get(header)}`,
        );
      }
    }
    copies.add(posix.join(...tracedDirectory.split(sep), file));
  }
  return copies;
}
