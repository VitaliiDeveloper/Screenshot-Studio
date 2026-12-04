// SPDX-License-Identifier: Apache-2.0
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { clientRootPaths, resolveProjectOutput, resolveReadableFile, type FileAccessPolicy } from "./mcp-file-access.js";
import { cleanupMcpTests } from "./mcp-test-support.js";
import { makeTempRoot } from "@screenshot-studio/core/test-support";

afterEach(cleanupMcpTests);

async function layout() {
  const project = await realpath(await makeTempRoot("mcp-access-project-"));
  const shared = await realpath(await makeTempRoot("mcp-access-shared-"));
  const outside = await realpath(await makeTempRoot("mcp-access-outside-"));
  const keys = join(shared, "data", "store-credentials");
  await mkdir(join(project, "art"), { recursive: true });
  await mkdir(keys, { recursive: true });
  await writeFile(join(project, "art", "hero.png"), "png");
  await writeFile(join(shared, "logo.png"), "png");
  await writeFile(join(outside, "secret.png"), "png");
  await writeFile(join(keys, "anything.json"), "{}");
  const policy: FileAccessPolicy = { projectRoot: project, readRoots: [], storeKeyFolder: keys };
  return { project, shared, outside, keys, policy };
}

describe("resolveReadableFile", () => {
  it("reads project files by relative or absolute path", async () => {
    const { project, policy } = await layout();
    await expect(resolveReadableFile(policy, "art/hero.png", "Image")).resolves.toBe(join(project, "art", "hero.png"));
    await expect(resolveReadableFile(policy, join(project, "art", "hero.png"), "Image")).resolves.toBe(join(project, "art", "hero.png"));
  });

  it("reads a client root only when the client shared it", async () => {
    const { shared, policy } = await layout();
    const file = join(shared, "logo.png");
    await expect(resolveReadableFile(policy, file, "Image")).rejects.toThrow(/must be inside the project folder \(this client shares no MCP roots\)/);
    await expect(resolveReadableFile({ ...policy, readRoots: [shared] }, file, "Image")).resolves.toBe(file);
  });

  it("refuses traversal, outside files, missing files, and folders", async () => {
    const { outside, policy } = await layout();
    const shared = { ...policy, readRoots: [] };
    await expect(resolveReadableFile(shared, join(outside, "secret.png"), "Image")).rejects.toThrow(/must be inside/);
    await expect(resolveReadableFile(shared, "../escape.png", "Image")).rejects.toThrow(/not found|must be inside/);
    await expect(resolveReadableFile(shared, "art/missing.png", "Image")).rejects.toThrow("Image not found: art/missing.png");
    await expect(resolveReadableFile(shared, "art", "Image")).rejects.toThrow("Image is not a file: art");
  });

  it("refuses a link inside a root that resolves outside every root", async () => {
    const { project, outside, policy } = await layout();
    // A junction needs no privilege on Windows; other platforms ignore the type.
    await symlink(outside, join(project, "linked"), "junction");
    await expect(resolveReadableFile(policy, "linked/secret.png", "Image")).rejects.toThrow(/must be inside/);
  });

  it("refuses hidden, credential-like, and key-like paths", async () => {
    const { project, policy } = await layout();
    await mkdir(join(project, ".private"));
    await writeFile(join(project, ".private", "a.png"), "png");
    await writeFile(join(project, "service-account.json"), "{}");
    await writeFile(join(project, "signing.pem"), "key");
    for (const path of [".private/a.png", "service-account.json", "signing.pem"]) {
      await expect(resolveReadableFile(policy, path, "File")).rejects.toThrow(/hidden, credential-like, or key-like/);
    }
  });

  it("refuses the store-key folder and store key file names under any root", async () => {
    const { shared, keys, policy } = await layout();
    await writeFile(join(shared, "app-store-connect.p8"), "key");
    const withShared = { ...policy, readRoots: [shared] };
    await expect(resolveReadableFile(withShared, join(keys, "anything.json"), "File")).rejects.toThrow(/store key file/);
    await expect(resolveReadableFile(withShared, join(shared, "app-store-connect.p8"), "File")).rejects.toThrow(/store key file/);
  });
});

describe("resolveProjectOutput", () => {
  it("accepts a portable project-relative path", async () => {
    const { project, policy } = await layout();
    await expect(resolveProjectOutput(policy, "copy/copy.csv", "Copy file")).resolves.toBe(join(project, "copy", "copy.csv"));
  });

  it("refuses absolute, traversing, backslashed, and hidden paths", async () => {
    const { outside, policy } = await layout();
    for (const path of [join(outside, "x.csv"), "../x.csv", "copy\\x.csv", "/x.csv", ".hidden/x.csv"]) {
      await expect(resolveProjectOutput(policy, path, "Copy file")).rejects.toThrow(/Copy file must/);
    }
  });

  it("refuses a folder link that leaves the project", async () => {
    const { project, outside, policy } = await layout();
    await symlink(outside, join(project, "out"), "junction");
    await expect(resolveProjectOutput(policy, "out/copy.csv", "Copy file")).rejects.toThrow(/leaves the project folder/);
  });
});

describe("clientRootPaths", () => {
  it("keeps local file roots and skips other schemes and malformed URLs", async () => {
    const folder = await makeTempRoot("mcp-access-root-");
    expect(clientRootPaths([
      { uri: pathToFileURL(folder).href },
      { uri: "https://example.com/repo" },
      { uri: "file://remote-host/share" },
    ])).toEqual(process.platform === "win32" ? [folder, "\\\\remote-host\\share"] : [folder]);
  });
});
