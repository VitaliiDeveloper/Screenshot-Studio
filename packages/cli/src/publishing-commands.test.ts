// SPDX-License-Identifier: Apache-2.0
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runPublishingCommand } from "./publishing-commands.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function exampleProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "publishing-command-"));
  roots.push(root);
  const path = join(root, "app-store-screenshots.json");
  await copyFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), path);
  return path;
}

describe("runPublishingCommand", () => {
  it("sets, shows and clears store identifiers through the validated project write", async () => {
    const path = await exampleProject();
    const original = await readFile(path, "utf8");

    expect(await runPublishingCommand(path, [], {}))
      .toBe("google packageName=(not set)\napple appId=(not set)\nmicrosoft storeId=(not set)");
    await runPublishingCommand(path, ["set"], { "google-package": "com.example.launch", "apple-app-id": "123" });
    expect(JSON.parse(await readFile(path, "utf8")).publishing)
      .toEqual({ google: { packageName: "com.example.launch" }, apple: { appId: "123" } });
    expect(await runPublishingCommand(path, ["show"], { json: "true" }))
      .toBe('{"apple":{"appId":"123"},"google":{"packageName":"com.example.launch"}}');
    await runPublishingCommand(path, ["set"], { "microsoft-store-id": "9NBLGGH4R315" });
    expect(await runPublishingCommand(path, ["show"], {}))
      .toBe("google packageName=com.example.launch\napple appId=123\nmicrosoft storeId=9NBLGGH4R315");

    await runPublishingCommand(path, ["clear", "google"], {});
    await runPublishingCommand(path, ["clear", "apple"], {});
    await runPublishingCommand(path, ["clear", "microsoft"], {});
    expect(await readFile(path, "utf8")).toBe(original);
  });

  it("rejects an invalid identifier without writing", async () => {
    const path = await exampleProject();
    const original = await readFile(path, "utf8");
    await expect(runPublishingCommand(path, ["set"], { "google-package": "../edits" })).rejects.toThrow(/package name/);
    await expect(runPublishingCommand(path, ["set"], { "microsoft-store-id": "9nblggh4r315" })).rejects.toThrow(/Microsoft Store ID must be/);
    await expect(runPublishingCommand(path, ["set"], {})).rejects.toThrow("requires --google-package, --apple-app-id or --microsoft-store-id");
    await expect(runPublishingCommand(path, ["clear", "amazon"], {})).rejects.toThrow("clear <google|apple|microsoft>");
    await expect(runPublishingCommand(path, ["show"], { "google-package": "com.example.app" }))
      .rejects.toThrow("--google-package applies only to publishing set");
    expect(await readFile(path, "utf8")).toBe(original);
  });
});
