// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFile } from "node:child_process";
import { createPrivateKey } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { promisify } from "node:util";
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

/** Stores whose key status `status()` reports itself. */
export type CredentialStoreId = "google" | "apple";
/** Every store with a saved upload key; the editor's Stores dialog and `screenshots store-key` save all three. */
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
 * .gitignore because the default data root sits under the launch directory). Every save first makes
 * the folder private to the current user (see `prepareStoreKeyFolder`) and refuses when it cannot.
 * Only `status` answers the browser; key paths and ids are for upload execution only, here and in `screenshots upload`. A
 * missing, unreadable, or malformed file means "not configured".
 */
export interface StoreCredentialStore {
  readonly directory: string;
  /**
   * Google Play and App Store Connect only. The editor reports the Microsoft Store key from
   * `microsoftCredentialsPath()` and the file's time (`storeCredentialStatuses` in apps/web).
   */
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
    // A probe: any parse failure means "not a key". The parser message could quote key material.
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

const SYMLINK_FOLDER_MESSAGE = "The store key folder is a symbolic link; remove it and try again";

/**
 * A folder on the way to the key folder is trusted only when no other user can rename or replace its
 * entries: owned by the current user or root, and writable by others only with the sticky bit (as
 * `/tmp`). Group write is allowed on the user's own folders only where each user has a private group,
 * the Linux norm; macOS puts every local user in the shared `staff` group, so it is refused there.
 */
export function assertTrustedKeyFolderAncestor(
  stats: Pick<Stats, "mode" | "uid">,
  currentUid: number,
  userPrivateGroups = process.platform !== "darwin",
): void {
  const ownedByUser = stats.uid === currentUid;
  if (!ownedByUser && stats.uid !== 0) {
    throw new StoreCredentialError(
      "A folder above the store key folder belongs to another user; set SCREENSHOT_STUDIO_DATA_ROOT to a folder of your own",
    );
  }
  const sticky = (stats.mode & 0o1000) !== 0;
  const writableByOthers = (stats.mode & 0o002) !== 0 || ((!ownedByUser || !userPrivateGroups) && (stats.mode & 0o020) !== 0);
  if (writableByOthers && !sticky) {
    throw new StoreCredentialError(
      "A folder above the store key folder is writable by other users; set SCREENSHOT_STUDIO_DATA_ROOT to a private folder",
    );
  }
}

/**
 * POSIX: the real data root and every folder above it must pass `assertTrustedKeyFolderAncestor`;
 * the key folder must be a real folder owned by the current user, and is tightened to `0700` through
 * a no-follow handle, so a folder created earlier with a looser mode is repaired, not trusted.
 * Returns the real key folder path, which writes use so the checked folder is the written one.
 */
async function preparePosixKeyFolder(directory: string): Promise<string> {
  const uid = process.getuid!();
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 });
  const realRoot = await realpath(dirname(directory));
  for (let path = realRoot; ; path = dirname(path)) {
    assertTrustedKeyFolderAncestor(await stat(path), uid);
    if (dirname(path) === path) break;
  }
  const folder = join(realRoot, basename(directory));
  await mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  if ((await lstat(folder)).isSymbolicLink()) throw new StoreCredentialError(SYMLINK_FOLDER_MESSAGE);
  const handle = await open(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ELOOP") throw new StoreCredentialError(SYMLINK_FOLDER_MESSAGE);
      if (error.code === "ENOTDIR") throw new StoreCredentialError("The store key folder is not a folder; remove it and try again");
      throw error;
    },
  );
  try {
    const stats = await handle.stat();
    if (stats.uid !== uid) {
      throw new StoreCredentialError("The store key folder belongs to another user; remove it and try again");
    }
    if ((stats.mode & 0o777) !== 0o700) await handle.chmod(0o700);
    if (((await handle.stat()).mode & 0o077) !== 0) {
      throw new StoreCredentialError("The store key folder could not be made private to your user; keys were not saved");
    }
  } finally {
    await handle.close();
  }
  return folder;
}

/** Runs a Windows system tool by its System32 path, never through a shell, and returns stdout. */
export type RunWindowsTool = (tool: "whoami.exe" | "icacls.exe", args: string[]) => Promise<string>;

const execFileAsync = promisify(execFile);
const runWindowsTool: RunWindowsTool = async (tool, args) => {
  const executable = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", tool);
  const { stdout } = await execFileAsync(executable, args, { encoding: "utf8", shell: false, windowsHide: true });
  return stdout;
};

const WINDOWS_RESTRICT_FAILED_MESSAGE =
  "The store key folder could not be restricted to your Windows account (a drive without file permissions, such as FAT32 or exFAT, cannot hold keys); keys were not saved";

/**
 * A mandatory integrity label's policy flags (no write, read, or execute up). icacls lists the label
 * that an elevated process gives a new folder as `Mandatory Label\High Mandatory Level:(..)(NW)`, but
 * it restricts lower-integrity writers and grants no access. The flags are matched rather than the
 * label name, which Windows localizes.
 */
const INTEGRITY_LABEL_POLICY = /\((?:NW|NR|NX)\)/;

/**
 * The `account:(rights)` access entries `icacls <path>` lists: the lines before its summary, where the
 * first line also starts with the path. Integrity labels are skipped because they grant nothing.
 */
export function icaclsAccessEntries(path: string, icaclsOutput: string): string[] {
  const lines = icaclsOutput.split(/\r?\n/);
  const end = lines.findIndex((line) => line.trim() === "");
  return (end === -1 ? lines : lines.slice(0, end))
    .map((line, index) => (index === 0 && line.startsWith(path) ? line.slice(path.length) : line).trim())
    .filter((entry) => entry.includes(":(") && !INTEGRITY_LABEL_POLICY.test(entry));
}

/** SYSTEM and Administrators: the entries a process token's default DACL gives a folder explicitly. */
const DEFAULT_DACL_SIDS = ["*S-1-5-18", "*S-1-5-32-544"];

/**
 * Windows ignores POSIX modes, so a new folder inherits its parent's ACL (often readable by every local
 * user), or, under a parent that passes nothing down, gets explicit entries from the process token's
 * default DACL (the user, SYSTEM, and for an elevated process Administrators). This removes the
 * inherited entries and those explicit ones, by SID so localized account names don't matter, then
 * grants one full-control entry to the current user's SID; Windows re-derives the inherited entries of
 * the files inside. The user then takes ownership, which the new entry permits without a privilege,
 * because an owner can always rewrite the ACL: another account that created or owned the folder could
 * otherwise grant itself access again. Finally exactly one entry must remain, so any other entry, added
 * by hand or in the gap before ownership changed, is refused rather than removed. An administrator can
 * still take ownership. A drive without ACLs (FAT32, exFAT) fails here.
 */
export async function restrictWindowsKeyFolder(folder: string, run: RunWindowsTool = runWindowsTool): Promise<void> {
  let entries: string[];
  try {
    const sid = /"(S-1-[0-9-]+)"\s*$/.exec((await run("whoami.exe", ["/user", "/fo", "csv", "/nh"])).trim())?.[1];
    if (!sid) throw new Error("no user SID");
    await run("icacls.exe", [folder, "/inheritance:r", "/q"]);
    await run("icacls.exe", [folder, "/remove:g", ...DEFAULT_DACL_SIDS, `*${sid}`, "/q"]);
    await run("icacls.exe", [folder, "/grant", `*${sid}:(OI)(CI)F`, "/q"]);
    await run("icacls.exe", [folder, "/setowner", `*${sid}`, "/q"]);
    entries = icaclsAccessEntries(folder, await run("icacls.exe", [folder]));
  } catch {
    // Fail closed: any failed step leaves the folder's ACL unproven, and the fixed message names the remedy.
    throw new StoreCredentialError(WINDOWS_RESTRICT_FAILED_MESSAGE);
  }
  if (entries.length !== 1) {
    // Account names are not secrets; naming them tells the user which entries to remove.
    const accounts = entries.map((entry) => entry.slice(0, entry.indexOf(":(")));
    throw new StoreCredentialError(
      `The store key folder grants access to other accounts (its access list: ${accounts.join(", ")}); `
      + "remove the folder or those entries and try again",
    );
  }
}

/** Refuses a symlink or junction planted as the key folder, so removing keys never follows one. */
async function assertKeyFolderNotLink(directory: string): Promise<void> {
  const stats = await lstat(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (stats?.isSymbolicLink()) throw new StoreCredentialError(SYMLINK_FOLDER_MESSAGE);
}

/** Makes the key folder private to the current user before a key is written, and returns the path to write in. */
async function prepareStoreKeyFolder(directory: string): Promise<string> {
  if (process.platform !== "win32") return preparePosixKeyFolder(directory);
  await mkdir(directory, { recursive: true });
  // A planted symlink or junction would send keys wherever it points, past the inside-project check.
  await assertKeyFolderNotLink(directory);
  await restrictWindowsKeyFolder(directory);
  return directory;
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
    const folder = await prepareStoreKeyFolder(directory);
    await writeFile(join(folder, ".gitignore"), "*\n", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    for (const [file, contents] of files) {
      await writePrivateJsonDocument({
        root: folder,
        targetPath: join(folder, file),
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
      // Status is advisory: a saved key that is missing, unreadable, or invalid cannot be used, so it
      // reads as not configured, and saving the key again repairs it. Errors could quote key material.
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
      await assertKeyFolderNotLink(directory);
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
