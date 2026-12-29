// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { packagedDataRoot } from "./data-root.js";
import { createStoreCredentialStore, type StoreCredentialStore } from "./store-credentials.js";

/** The keys saved in the editor's Stores or by `store-key save`. Only the CLI entry point hands them to an upload. */
export interface SavedStoreKeys {
  store: StoreCredentialStore;
  /** Shows the plan and asks a person. Absent without an interactive terminal, where a saved key is refused. */
  confirm?: (plan: string) => Promise<boolean>;
}

/** The confirmation of a saved-key upload, or a refusal where nobody can answer it. */
export function requireConfirmation({ confirm }: SavedStoreKeys, explicitKey: string): (plan: string) => Promise<boolean> {
  if (!confirm) {
    throw new Error(`A saved store key uploads only after a person confirms the plan in an interactive terminal; elsewhere, such as in CI, pass ${explicitKey}`);
  }
  return confirm;
}

/** On stderr, so `--json` stdout stays one report. Enter, Ctrl+C and Ctrl+D all decline. */
function confirmInTerminal(plan: string): Promise<boolean> {
  return new Promise((resolve) => {
    const terminal = createInterface({ input: process.stdin, output: process.stderr });
    terminal.once("close", () => resolve(false));
    terminal.question(`${plan}\nType "yes" to replace these screenshots in the store: `, (answer) => {
      resolve(answer.trim().toLowerCase() === "yes");
      terminal.close();
    });
  });
}

export function terminalSavedStoreKeys(): SavedStoreKeys {
  return {
    store: createStoreCredentialStore(packagedDataRoot(process.env, process.platform, homedir())),
    ...(process.stdin.isTTY && process.stderr.isTTY ? { confirm: confirmInTerminal } : {}),
  };
}
