// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { posix, resolve, win32 } from "node:path";

/**
 * The packaged host runs from a temporary copy that `cleanup()` deletes, and a global install sets no
 * INIT_CWD, so the editor's default `.screenshot-studio` would land inside that copy. Managed projects,
 * recent projects, and store keys go to a per-user folder instead.
 */
export function packagedDataRoot(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (env.SCREENSHOT_STUDIO_DATA_ROOT) return resolve(env.SCREENSHOT_STUDIO_DATA_ROOT);
  const path = platform === "win32" ? win32 : posix;
  const base = platform === "win32"
    ? env.LOCALAPPDATA ?? path.join(home, "AppData", "Local")
    : platform === "darwin"
      ? path.join(home, "Library", "Application Support")
      : env.XDG_DATA_HOME ?? path.join(home, ".local", "share");
  return path.join(base, "screenshot-studio");
}
