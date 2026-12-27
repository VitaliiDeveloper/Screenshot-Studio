// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { builtInFontResponse } from "@screenshot-studio/core/fonts/files";
import { BUILT_IN_FONT_FILES } from "@screenshot-studio/core/model";

/**
 * The built-in renderer fonts at the `/fonts/<file>` URLs `built-in-fonts.css` names. The bytes live
 * in core (`packages/core/assets/fonts`) and this route answers with the same core response the CLI
 * render host uses, so the editor, its `/render` page, and CLI export load identical files.
 * `next build` prerenders one response per catalog file, so the standalone editor needs no
 * checkout path at runtime; any other name is a 404. That route output is the web archive's only
 * copy of the font files: `pnpm build:cli-package` checks each prerendered response against the CLI
 * render host's (`scripts/build-editor-fonts.mjs`) and leaves the traced shared files out.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams(): { file: string }[] {
  return BUILT_IN_FONT_FILES.map((file) => ({ file }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  return builtInFontResponse((await params).file);
}
