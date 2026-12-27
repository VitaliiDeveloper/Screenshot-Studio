// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmod, mkdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join, win32 } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makeTempRoot, removeTempRoots } from "@screenshot-studio/core/test-support";
import {
  assertTrustedKeyFolderAncestor,
  createStoreCredentialStore,
  icaclsAccessEntries,
  restrictWindowsKeyFolder,
  StoreCredentialError,
  type RunWindowsTool,
} from "./store-credentials.js";

const posix = process.platform !== "win32";
const windows = process.platform === "win32";

/** A throwaway key generated per run; never a real store key. */
function fakeGoogleServiceAccount(): string {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return JSON.stringify({
    client_email: "fake@example.invalid",
    private_key: privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
  });
}

let root: string;

beforeEach(async () => {
  root = await makeTempRoot("store-credentials-cli-");
});

afterEach(removeTempRoots);

describe("key folder ancestor trust", () => {
  const me = 1000;
  it("trusts folders of the current user or root that no other user can change", () => {
    for (const stats of [
      { uid: me, mode: 0o40755 },
      { uid: me, mode: 0o40775 },
      { uid: 0, mode: 0o40755 },
      { uid: 0, mode: 0o41777 },
      { uid: me, mode: 0o41777 },
    ]) {
      expect(() => assertTrustedKeyFolderAncestor(stats, me, true)).not.toThrow();
    }
  });

  it("refuses group write on the user's own folders where users share a group, as on macOS", () => {
    expect(() => assertTrustedKeyFolderAncestor({ uid: me, mode: 0o40775 }, me, false)).toThrow("writable by other users");
    expect(() => assertTrustedKeyFolderAncestor({ uid: me, mode: 0o40755 }, me, false)).not.toThrow();
  });

  it("refuses folders another user owns or can change", () => {
    expect(() => assertTrustedKeyFolderAncestor({ uid: 1001, mode: 0o40755 }, me)).toThrow("belongs to another user");
    expect(() => assertTrustedKeyFolderAncestor({ uid: me, mode: 0o40777 }, me)).toThrow("writable by other users");
    expect(() => assertTrustedKeyFolderAncestor({ uid: 0, mode: 0o40775 }, me)).toThrow("writable by other users");
    expect(() => assertTrustedKeyFolderAncestor({ uid: 0, mode: 0o40757 }, me)).toThrow(StoreCredentialError);
  });
});

describe("Windows key folder restriction", () => {
  const sid = "S-1-5-21-1111111111-2222222222-3333333333-1001";
  const folder = "C:\\data\\store-credentials";

  function fakeTools(aclListing: string, failOn?: string) {
    const calls: Array<[string, string[]]> = [];
    const run: RunWindowsTool = async (tool, args) => {
      calls.push([tool, args]);
      if (failOn === tool) throw new Error("tool failed: secret-looking output");
      if (tool === "whoami.exe") return `"host\\user","${sid}"\r\n`;
      return args.length === 1 ? aclListing : "Successfully processed 1 files; Failed processing 0 files\r\n";
    };
    return { calls, run };
  }

  it("removes inherited and default entries, grants only the current user's SID, then takes ownership, as argument arrays", async () => {
    const { calls, run } = fakeTools(`${folder} HOST\\user:(OI)(CI)(F)\r\n\r\nSuccessfully processed 1 files; Failed processing 0 files\r\n`);
    await restrictWindowsKeyFolder(folder, run);
    expect(calls).toEqual([
      ["whoami.exe", ["/user", "/fo", "csv", "/nh"]],
      ["icacls.exe", [folder, "/inheritance:r", "/q"]],
      ["icacls.exe", [folder, "/remove:g", "*S-1-5-18", "*S-1-5-32-544", `*${sid}`, "/q"]],
      ["icacls.exe", [folder, "/grant", `*${sid}:(OI)(CI)F`, "/q"]],
      ["icacls.exe", [folder, "/setowner", `*${sid}`, "/q"]],
      ["icacls.exe", [folder]],
    ]);
  });

  it("accepts the integrity label an elevated process gives the folder, which grants no access", async () => {
    const { run } = fakeTools(
      `${folder} HOST\\user:(OI)(CI)(F)\r\n                   Mandatory Label\\High Mandatory Level:(OI)(NP)(IO)(NW)\r\n\r\n`
      + "Successfully processed 1 files; Failed processing 0 files\r\n",
    );
    await expect(restrictWindowsKeyFolder(folder, run)).resolves.toBeUndefined();
  });

  it("refuses a folder that still grants another account", async () => {
    const { run } = fakeTools(
      `${folder} HOST\\user:(OI)(CI)(F)\r\n                   Everyone:(R)\r\n\r\nSuccessfully processed 1 files; Failed processing 0 files\r\n`,
    );
    await expect(restrictWindowsKeyFolder(folder, run)).rejects.toThrow(
      "The store key folder grants access to other accounts (its access list: HOST\\user, Everyone)",
    );
  });

  it("refuses with fixed text when a tool fails", async () => {
    for (const failOn of ["whoami.exe", "icacls.exe"]) {
      const { run } = fakeTools("", failOn);
      const error = await restrictWindowsKeyFolder(folder, run).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(StoreCredentialError);
      expect((error as Error).message).toBe(
        "The store key folder could not be restricted to your Windows account (a drive without file permissions, such as FAT32 or exFAT, cannot hold keys); keys were not saved",
      );
    }
  });
});

describe("clearing store keys", () => {
  it("refuses a symlink or junction planted as the key folder and leaves its target alone", async () => {
    const elsewhere = join(root, "elsewhere");
    await mkdir(elsewhere);
    const victim = join(elsewhere, "google-play-service-account.json");
    await writeFile(victim, "keep\n");
    const store = createStoreCredentialStore(join(root, "data"));
    await mkdir(join(root, "data"), { recursive: true });
    await symlink(elsewhere, store.directory, windows ? "junction" : "dir");
    await expect(store.clear("google")).rejects.toThrow("symbolic link");
    expect(await readFile(victim, "utf8")).toBe("keep\n");
  });

  it("does nothing when no key folder exists yet", async () => {
    await expect(createStoreCredentialStore(join(root, "data")).clear("apple")).resolves.toBeUndefined();
  });
});

describe.skipIf(!windows)("store key folder on Windows", () => {
  const icacls = (path: string) => execFileSync(
    win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"),
    [path],
    { encoding: "utf8", windowsHide: true },
  );
  // A PowerShell 7 parent (as on CI) leaves its PSModulePath behind, which stops Windows PowerShell 5.1
  // from loading Get-Acl's module; without it, 5.1 falls back to its own module folders.
  const windowsPowerShellEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "psmodulepath"),
  );
  const ownerSidOf = (path: string) => execFileSync(
    win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-Command", "(Get-Acl -LiteralPath $env:KEY_FOLDER).GetOwner([System.Security.Principal.SecurityIdentifier]).Value"],
    { encoding: "utf8", windowsHide: true, env: { ...windowsPowerShellEnv, KEY_FOLDER: path } },
  ).trim();
  const entries = (path: string) => icaclsAccessEntries(path, icacls(path));

  it("leaves the folder and the saved key readable by the current user only", async () => {
    const store = createStoreCredentialStore(root);
    await store.setGoogle(fakeGoogleServiceAccount());
    expect(entries(store.directory)).toHaveLength(1);
    expect(entries(store.directory)[0]).toContain("(OI)(CI)(F)");
    const keyPath = await store.googleServiceAccountPath();
    expect(keyPath).toBeDefined();
    expect(entries(keyPath!)).toHaveLength(1);
    expect(execFileSync(
      win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      { encoding: "utf8", windowsHide: true },
    )).toContain(ownerSidOf(store.directory));
  });

  it("repairs a key folder that already exists with the parent's ACL", async () => {
    const store = createStoreCredentialStore(root);
    await mkdir(store.directory, { recursive: true });
    await writeFile(join(store.directory, "app-store-connect.json"), "{}\n");
    expect(entries(store.directory).length).toBeGreaterThan(1);
    await store.setGoogle(fakeGoogleServiceAccount());
    expect(entries(store.directory)).toHaveLength(1);
    expect(entries(join(store.directory, "app-store-connect.json"))).toHaveLength(1);
  });

  it("drops SYSTEM and Administrators where a parent passes nothing down and the token's defaults apply", async () => {
    const sid = /"(S-1-[0-9-]+)"\s*$/.exec(execFileSync(
      win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "whoami.exe"),
      ["/user", "/fo", "csv", "/nh"],
      { encoding: "utf8", windowsHide: true },
    ).trim())![1]!;
    const isolated = join(root, "no-inheritance");
    await mkdir(isolated);
    // Full control for the user only, with no (OI)(CI): new folders below get explicit entries from the
    // process token's default DACL, as on an elevated CI runner, instead of inherited ones.
    execFileSync(
      win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"),
      [isolated, "/inheritance:r", "/grant:r", `*${sid}:F`, "/q"],
      { windowsHide: true },
    );
    const store = createStoreCredentialStore(isolated);
    await store.setGoogle(fakeGoogleServiceAccount());
    expect(entries(store.directory)).toHaveLength(1);
    expect(entries(store.directory)[0]).toContain("(OI)(CI)(F)");
  });
});

describe.skipIf(!posix)("store key folder on POSIX", () => {
  const modeOf = async (path: string) => (await stat(path)).mode & 0o7777;

  it("tightens a key folder that already exists with a looser mode", async () => {
    const store = createStoreCredentialStore(root);
    await mkdir(store.directory, { recursive: true });
    await chmod(store.directory, 0o755);
    await store.setGoogle(fakeGoogleServiceAccount());
    expect(await modeOf(store.directory)).toBe(0o700);
    expect(await modeOf((await store.googleServiceAccountPath())!)).toBe(0o600);
  });

  it("refuses a data root under a folder every user can write", async () => {
    const shared = join(root, "shared");
    await mkdir(shared);
    await chmod(shared, 0o777);
    const store = createStoreCredentialStore(join(shared, "data"));
    await expect(store.setGoogle(fakeGoogleServiceAccount())).rejects.toThrow("writable by other users");
    await expect(stat(join(shared, "data", "store-credentials"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("accepts a data root under a sticky folder every user can write", async () => {
    const shared = join(root, "sticky");
    await mkdir(shared);
    await chmod(shared, 0o1777);
    const store = createStoreCredentialStore(join(shared, "data"));
    await store.setGoogle(fakeGoogleServiceAccount());
    expect(await modeOf(store.directory)).toBe(0o700);
  });

  it("refuses a file in place of the key folder", async () => {
    const store = createStoreCredentialStore(root);
    await writeFile(store.directory, "not a folder");
    await expect(store.setGoogle(fakeGoogleServiceAccount())).rejects.toThrow("not a folder");
  });
});
