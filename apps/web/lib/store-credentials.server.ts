// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { stat } from "node:fs/promises";
import {
  createStoreCredentialStore,
  type StoreCredentialStatus,
  type StoreCredentialStore,
  type StoreKeyId,
} from "@screenshot-studio/cli/store-credentials";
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

/**
 * `{ configured, updatedAt }` for every store the editor uploads to. The key store reports Google and
 * Apple itself; the Microsoft Store key counts as configured only when the upload could read it, the
 * same rule, and its timestamp is the file's.
 */
export async function storeCredentialStatuses(store: StoreCredentialStore): Promise<Record<StoreKeyId, StoreCredentialStatus>> {
  const microsoftPath = await store.microsoftCredentialsPath();
  const microsoft: StoreCredentialStatus = microsoftPath
    ? await stat(microsoftPath).then(
      ({ mtime }) => ({ configured: true, updatedAt: mtime.toISOString() }),
      () => ({ configured: false, updatedAt: null }),
    )
    : { configured: false, updatedAt: null };
  return { ...await store.status(), microsoft };
}
