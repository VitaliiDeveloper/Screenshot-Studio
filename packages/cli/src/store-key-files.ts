// SPDX-License-Identifier: Apache-2.0
import { realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

export const GOOGLE_KEY_FILE = "google-play-service-account.json";
export const APPLE_IDS_FILE = "app-store-connect.json";
export const APPLE_KEY_FILE = "app-store-connect.p8";
export const MICROSOFT_KEY_FILE = "microsoft-store.json";

/**
 * Where store keys live under a data root. Apart from anything that reads keys, so agent code can close
 * the folder to its sandboxes without importing it.
 */
export function storeKeyFolder(root: string): string {
  return join(resolve(root), "store-credentials");
}

/** Resolves symlinks in the longest existing prefix, so a not-yet-created folder still compares by its real parent. */
export async function realPathOf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(await realPathOf(parent), basename(path));
  }
}
