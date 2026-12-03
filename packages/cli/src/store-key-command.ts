// SPDX-License-Identifier: Apache-2.0
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { readAppStoreConnectKey } from "./app-store-connect-client.js";
import { rejectFlagsOutsideSubcommand } from "./command-flags.js";
import { readGooglePlayServiceAccount } from "./google-play-client.js";
import { DEFAULT_PROJECT_FILENAME } from "./project-io.js";
import type { SavedStoreKeys } from "./saved-store-keys.js";
import { realPathOf } from "./store-key-files.js";
import { refuseAgentUpload } from "./upload-command.js";

export const STORE_KEY_USAGE = [
  "Usage: screenshots store-key save --store apple --key-id <id> --issuer-id <id> --key-path <path>",
  "       screenshots store-key save --store google --service-account <path>",
  "       screenshots store-key remove --store <google|apple>",
].join("\n");

const LABELS = { apple: "App Store Connect", google: "Google Play" } as const;

/** Keys never go inside a project folder, where they could be archived or committed with it. */
async function assertOutsideProjects(directory: string): Promise<void> {
  for (let folder = await realPathOf(directory); ; folder = dirname(folder)) {
    if (existsSync(join(folder, DEFAULT_PROJECT_FILENAME))) {
      throw new Error(`The store key folder would be inside the project ${folder}; set SCREENSHOT_STUDIO_DATA_ROOT to a folder outside it`);
    }
    if (folder === dirname(folder)) return;
  }
}

/** `screenshots store-key`: saves or removes the key `screenshots upload` and the editor use. Human-only. */
export async function runStoreKeyCommand(
  args: string[],
  flags: Record<string, string>,
  { store: keys, confirm }: SavedStoreKeys,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  refuseAgentUpload(env, "store-key");
  if (!confirm) throw new Error("screenshots store-key is a human-only action and needs an interactive terminal");
  const [subcommand, extra] = args;
  const { store } = flags;
  if ((subcommand !== "save" && subcommand !== "remove") || extra || (store !== "apple" && store !== "google")) throw new Error(STORE_KEY_USAGE);
  rejectFlagsOutsideSubcommand("store-key", subcommand, flags, {
    "key-id": ["save"], "issuer-id": ["save"], "key-path": ["save"], "service-account": ["save"],
  });
  if (subcommand === "remove") {
    await keys.clear(store);
    return `No ${LABELS[store]} key is saved in ${keys.directory}`;
  }

  if (store === "apple") {
    const { "key-id": keyId, "issuer-id": issuerId, "key-path": keyPath } = flags;
    if (!keyId || !issuerId || !keyPath || flags["service-account"]) throw new Error(STORE_KEY_USAGE);
    await assertOutsideProjects(keys.directory);
    await readAppStoreConnectKey(resolve(keyPath), keyId, issuerId);
    await keys.setApple({ keyId, issuerId, privateKey: await readFile(resolve(keyPath), "utf8") });
  } else {
    const accountPath = flags["service-account"];
    if (!accountPath || flags["key-id"] || flags["issuer-id"] || flags["key-path"]) throw new Error(STORE_KEY_USAGE);
    await assertOutsideProjects(keys.directory);
    await readGooglePlayServiceAccount(resolve(accountPath));
    await keys.setGoogle(await readFile(resolve(accountPath), "utf8"));
  }
  return `Saved the ${LABELS[store]} key in ${keys.directory}\nUpload with: screenshots upload --store ${store}`;
}
