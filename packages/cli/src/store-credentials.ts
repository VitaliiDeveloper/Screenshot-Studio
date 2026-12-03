// SPDX-License-Identifier: Apache-2.0
import { createPrivateKey } from "node:crypto";
import { lstat, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseMicrosoftStoreCredentials } from "./microsoft-store-client.js";
import { writePrivateJsonDocument } from "./private-json-document.js";
import {
  APPLE_IDS_FILE,
  APPLE_KEY_FILE,
  GOOGLE_KEY_FILE as GOOGLE_FILE,
  MICROSOFT_KEY_FILE as MICROSOFT_FILE,
  realPathOf,
  storeKeyFolder,
} from "./store-key-files.js";

/** Stores whose key the editor's Stores dialog manages. */
export type CredentialStoreId = "google" | "apple";
/** Every store with a saved upload key; the Microsoft Store key is saved with `screenshots store-key` only. */
export type StoreKeyId = CredentialStoreId | "microsoft";

export interface StoreCredentialStatus {
  configured: boolean;
  updatedAt: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface AppleStoreCredentials {
  keyId: string;
  issuerId: string;
  /** The `.p8` contents. */
  privateKey: string;
}

/** What the Apple upload CLI reads: the ids and the path of the `.p8` key. */
export interface AppleUploadCredentials {
  keyId: string;
  issuerId: string;
  keyPath: string;
}

/**
 * Store keys for uploads, as `0600` files in `<data root>/store-credentials/` (`0700`, with a `*`
 * .gitignore because the default data root sits under the launch directory). Only `status` answers
 * the browser; key paths and ids are for upload execution only, here and in `screenshots upload`. A
 * missing, unreadable, or malformed file means "not configured".
 */
export interface StoreCredentialStore {
  readonly directory: string;
  /** The editor-managed stores only; the browser has no use for the Microsoft Store key's state. */
  status(): Promise<Record<CredentialStoreId, StoreCredentialStatus>>;
  /** `json` is the service-account key file as downloaded from Google Cloud. */
  setGoogle(json: string): Promise<void>;
  setApple(credentials: AppleStoreCredentials): Promise<void>;
  /** `json` is the `{ tenantId, clientId, clientSecret }` file `screenshots upload --credentials` reads. */
  setMicrosoft(json: string): Promise<void>;
  clear(store: StoreKeyId): Promise<void>;
  /** The key file `screenshots upload --service-account` reads, when one is configured. */
  googleServiceAccountPath(): Promise<string | undefined>;
  /** The key ids and the `.p8` path `screenshots upload --store apple` reads, when configured. */
  appleCredentials(): Promise<AppleUploadCredentials | undefined>;
  /** The credentials file `screenshots upload --store microsoft --credentials` reads, when one is configured. */
  microsoftCredentialsPath(): Promise<string | undefined>;
}

/** Messages are fixed text: a parser message would quote the input, which holds the private key. */
export class StoreCredentialError extends Error {}

function isPrivateKey(pem: string): boolean {
  try {
    createPrivateKey(pem);
    return true;
  } catch {
    return false;
  }
}

/** Mirrors `readGooglePlayServiceAccount`, so a key the editor accepts is one the CLI can read. */
export function validateGoogleServiceAccount(json: string): void {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new StoreCredentialError("The Google Play service account file is not valid JSON");
  }
  if (!isRecord(raw) || typeof raw.client_email !== "string" || typeof raw.private_key !== "string") {
    throw new StoreCredentialError("The Google Play service account file needs client_email and private_key");
  }
  if (!isPrivateKey(raw.private_key)) {
    throw new StoreCredentialError("The Google Play service account private_key is not a valid PEM key");
  }
}

/** The same check `screenshots upload --store microsoft` applies, so a saved key is one the upload can read. */
export function validateMicrosoftStoreCredentials(json: string): void {
  try {
    parseMicrosoftStoreCredentials(json);
  } catch (error) {
    throw new StoreCredentialError((error as Error).message);
  }
}

export function validateAppleCredentials(value: unknown): AppleStoreCredentials {
  if (!isRecord(value)) throw new StoreCredentialError("Apple credentials need keyId, issuerId and privateKey");
  const { keyId, issuerId, privateKey } = value;
  if (typeof keyId !== "string" || !/^[A-Z0-9]{10}$/.test(keyId)) {
    throw new StoreCredentialError("Apple key id must be the 10-character App Store Connect API key id");
  }
  if (typeof issuerId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(issuerId)) {
    throw new StoreCredentialError("Apple issuer id must be the App Store Connect issuer UUID");
  }
  if (typeof privateKey !== "string" || !isPrivateKey(privateKey)) {
    throw new StoreCredentialError("The Apple .p8 key is not a valid private key");
  }
  return { keyId, issuerId, privateKey };
}

/** Keys never go inside a project folder, where they could be archived or committed with it. */
export async function assertCredentialsOutsideProject(store: StoreCredentialStore, projectDirectory: string): Promise<void> {
  const path = relative(await realPathOf(resolve(projectDirectory)), await realPathOf(store.directory));
  const outside = path === ".." || path.startsWith(`..${sep}`) || isAbsolute(path);
  if (!outside) {
    throw new StoreCredentialError(
      "The editor data folder is inside this project, so store keys would be saved with it; start the editor with SCREENSHOT_STUDIO_DATA_ROOT set to a folder outside the project",
    );
  }
}

export function createStoreCredentialStore(root: string): StoreCredentialStore {
  const directory = storeKeyFolder(root);
  const pathOf = (file: string) => join(directory, file);
  let queue: Promise<unknown> = Promise.resolve();

  const serialized = (operation: () => Promise<void>): Promise<void> => {
    const run = queue.then(operation);
    queue = run.catch(() => undefined);
    return run;
  };
  const write = (files: Array<[file: string, contents: string]>) => serialized(async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    // A planted symlink would send keys wherever it points, past the inside-project check.
    if ((await lstat(directory)).isSymbolicLink()) {
      throw new StoreCredentialError("The store key folder is a symbolic link; remove it and try again");
    }
    await writeFile(join(directory, ".gitignore"), "*\n", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    for (const [file, contents] of files) {
      await writePrivateJsonDocument({
        root: directory,
        targetPath: pathOf(file),
        stagePrefix: `.${file}`,
        label: "Store credentials",
        contents,
        openFile: open,
        rename,
      });
    }
  });
  const readValid = async <T>(parse: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await parse();
    } catch {
      return undefined;
    }
  };
  const read = (file: string) => readFile(pathOf(file), "utf8");
  const readApple = () => readValid(async () => {
    const ids: unknown = JSON.parse(await read(APPLE_IDS_FILE));
    const valid = validateAppleCredentials({ ...(isRecord(ids) ? ids : {}), privateKey: await read(APPLE_KEY_FILE) });
    return { keyId: valid.keyId, issuerId: valid.issuerId, keyPath: pathOf(APPLE_KEY_FILE) };
  });
  const googleConfigured = async () => (await readValid(async () => {
    validateGoogleServiceAccount(await read(GOOGLE_FILE));
    return true;
  })) === true;
  const microsoftConfigured = async () => (await readValid(async () => {
    validateMicrosoftStoreCredentials(await read(MICROSOFT_FILE));
    return true;
  })) === true;
  const statusOf = async (file: string, configured: boolean): Promise<StoreCredentialStatus> => {
    if (!configured) return { configured: false, updatedAt: null };
    const { mtime } = await stat(pathOf(file));
    return { configured: true, updatedAt: mtime.toISOString() };
  };

  return {
    directory,
    async status() {
      return {
        google: await statusOf(GOOGLE_FILE, await googleConfigured()),
        apple: await statusOf(APPLE_IDS_FILE, (await readApple()) !== undefined),
      };
    },
    async setGoogle(json) {
      validateGoogleServiceAccount(json);
      return write([[GOOGLE_FILE, json]]);
    },
    async setApple(credentials) {
      const { keyId, issuerId, privateKey } = validateAppleCredentials(credentials);
      // The key first: ids without a readable key still read as "not configured".
      return write([[APPLE_KEY_FILE, privateKey], [APPLE_IDS_FILE, `${JSON.stringify({ keyId, issuerId })}\n`]]);
    },
    async setMicrosoft(json) {
      validateMicrosoftStoreCredentials(json);
      return write([[MICROSOFT_FILE, json]]);
    },
    clear: (store) => serialized(async () => {
      const files = { google: [GOOGLE_FILE], apple: [APPLE_IDS_FILE, APPLE_KEY_FILE], microsoft: [MICROSOFT_FILE] }[store];
      for (const file of files) {
        await rm(pathOf(file), { force: true });
      }
    }),
    async googleServiceAccountPath() {
      return (await googleConfigured()) ? pathOf(GOOGLE_FILE) : undefined;
    },
    appleCredentials: readApple,
    async microsoftCredentialsPath() {
      return (await microsoftConfigured()) ? pathOf(MICROSOFT_FILE) : undefined;
    },
  };
}
