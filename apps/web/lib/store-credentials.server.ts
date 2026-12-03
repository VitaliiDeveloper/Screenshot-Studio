// SPDX-License-Identifier: Apache-2.0
import { createStoreCredentialStore, type StoreCredentialStore } from "@screenshot-studio/cli/store-credentials";
import { resolveManagedProjectStorageConfig } from "@web/lib/managed-projects/managed-project-config.server.js";

export * from "@screenshot-studio/cli/store-credentials";

const GLOBAL_KEY = Symbol.for("screenshot-studio.store-credential-stores");

/** One store per data root, shared across Next module evaluations so its write queue is too. */
export function sharedStoreCredentialStore(): StoreCredentialStore {
  const root = resolveManagedProjectStorageConfig().root;
  const serverGlobal = globalThis as typeof globalThis & { [key: symbol]: Map<string, StoreCredentialStore> | undefined };
  const stores = serverGlobal[GLOBAL_KEY] ??= new Map();
  let store = stores.get(root);
  if (!store) stores.set(root, store = createStoreCredentialStore(root));
  return store;
}
