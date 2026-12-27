// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { APP_ID } from "./app-store-connect-test-support.js";
import { runAppStoreUploadCommand } from "./app-store-upload-command.js";
import { oneScreenFails, storeSpecsPath, setupAppStoreUploadFixture } from "./app-store-upload-command-test-support.js";

const { mock, fixture, dependencies, expectNoSecrets, mutations } = setupAppStoreUploadFixture();

describe("runAppStoreUploadCommand", () => {
  it("replaces each touched set in plan order, creating missing sets, without leaking credentials", async () => {
    const { projectPath, keyPath } = await fixture();
    const deps = dependencies({ APP_STORE_CONNECT_KEY_PATH: keyPath });

    const { output, exitCode } = await runAppStoreUploadCommand({ project: projectPath, store: "apple", json: "true" }, storeSpecsPath, deps);

    expect(exitCode).toBe(0);
    expect(mock.asc.versionQueries.map((query) => [query.get("filter[platform]"), query.get("filter[appVersionState]")])).toEqual([[
      "IOS",
      "PREPARE_FOR_SUBMISSION,READY_FOR_REVIEW,DEVELOPER_REJECTED,REJECTED,METADATA_REJECTED,WAITING_FOR_REVIEW,INVALID_BINARY",
    ]]);
    expect(mock.asc.calls.slice(0, 7)).toEqual([
      `GET /apps/${APP_ID}/appStoreVersions`,
      "GET /appStoreVersions/ver-1/appStoreVersionLocalizations",
      "GET /appStoreVersionLocalizations/loc-en/appScreenshotSets",
      "GET /appScreenshotSets/set-en/appScreenshots",
      "GET /appStoreVersionLocalizations/loc-de/appScreenshotSets",
      "DELETE /appScreenshots/old-a",
      "DELETE /appScreenshots/old-b",
    ]);
    expect(mutations()).toEqual([
      "DELETE /appScreenshots/old-a",
      "DELETE /appScreenshots/old-b",
      ...[1, 2, 3].flatMap((n) => ["POST /appScreenshots", `PUT upload shot-${n} part 0`, `PUT upload shot-${n} part 1`, `PATCH /appScreenshots/shot-${n}`]),
      "POST /appScreenshotSets",
      "POST /appScreenshots", "PUT upload shot-4 part 0", "PUT upload shot-4 part 1", "PATCH /appScreenshots/shot-4",
    ]);
    expect(mock.asc.screenshots.get("set-en")).toEqual(["shot-1", "shot-2", "shot-3"]);
    expect(mock.asc.sets.at(-1)).toEqual({ id: "set-new-2", localization: "loc-de", displayType: "APP_IPHONE_61" });
    expect(mock.asc.screenshots.get("set-new-2")).toEqual(["shot-4"]);
    expect(mock.asc.screenshots.get("set-en-ipad")).toEqual(["old-ipad"]);
    expect(mock.asc.parts.every(({ authorization, contentType }) => authorization === undefined && contentType === "image/png")).toBe(true);
    expect(Buffer.concat(mock.asc.parts.filter(({ screenshot }) => screenshot === "shot-1").map(({ bytes }) => bytes)).toString()).toBe("png-bytes-0");
    expect(mock.asc.checksums.get("shot-4")).toBe(createHash("md5").update("png-bytes-3").digest("hex"));
    expect(mock.asc.calls.filter((call) => call === "GET /appScreenshots/shot-1")).toHaveLength(2);

    const report = JSON.parse(output);
    expect(report).toMatchObject({ store: "apple", appId: APP_ID, dryRun: false, versions: [{ platform: "IOS", versionString: "1.2", state: "PREPARE_FOR_SUBMISSION" }] });
    expect(report.locales.map(({ locale, sets }: { locale: string; sets: Array<{ displayType: string; state: string; replace: unknown }> }) =>
      [locale, sets.map(({ displayType, state, replace }) => [displayType, state, replace])])).toEqual([
      ["en-US", [["APP_IPHONE_61", "replaced", [{ id: "old-a" }, { id: "old-b" }]]]],
      ["de-DE", [["APP_IPHONE_61", "replaced", []]]],
    ]);
    expect(report.skipped).toEqual([{
      screenId: "duo", platform: "apple", device: "iphone", sizeId: "duo-inner",
      reason: "The App Store Connect API has no display type for iPhone Duo screenshots",
    }]);
    expectNoSecrets(output);
  });

  it("uploads nothing when one screen fails to render", async () => {
    const { projectPath, keyPath } = await fixture();
    const rendering = await oneScreenFails(projectPath, "hero-de");

    await expect(runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath },
      storeSpecsPath,
      { ...dependencies(), ...rendering },
    )).rejects.toThrow('Failed to export screen "hero-de"');

    expect(rendering.exportBundle).toHaveBeenCalledOnce();
    expect(mutations()).toEqual([]);
  });

  it("stops before rendering when the project changes after it was planned", async () => {
    const { projectPath, keyPath } = await fixture();
    const deps = dependencies();
    const prepareRender = async () => writeFile(projectPath, `${await readFile(projectPath, "utf8")}\n`);

    await expect(runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath },
      storeSpecsPath,
      { ...deps, prepareRender },
    )).rejects.toThrow("nothing was rendered or changed on the store");

    expect(deps.exportBundle).not.toHaveBeenCalled();
    expect(mutations()).toEqual([]);
  });

  it("stops at a screenshot that fails processing, reports the set partial and the rest untouched, and exits non-zero", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.failProcessing.add("shot-2");

    const { output, exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath },
      storeSpecsPath,
      dependencies(),
    );

    expect(exitCode).toBe(1);
    expect(output).toContain("IOS en-US APP_IPHONE_61: upload hero, save-fast, stay-organized (replaces 2 current): partial (App Store Connect could not process a screenshot: The dimensions of one or more screenshots are wrong.)");
    expect(output).toContain("IOS de-DE APP_IPHONE_61: upload hero-de (replaces 0 current): untouched");
    expect(output).toMatch(/Replaced 0 of 2 screenshot sets$/);
    expect(mock.asc.calls).not.toContain("POST /appScreenshotSets");
    expectNoSecrets(output);
  });

  it("reports a set failed when its first change is rejected", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.fail = [{ method: "DELETE", path: "/appScreenshots/old-a" }];

    const { output, exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath, json: "true" },
      storeSpecsPath,
      dependencies(),
    );

    expect(exitCode).toBe(1);
    const sets = JSON.parse(output).locales.map(({ sets: [set] }: { sets: Array<{ state: string; error?: string }> }) => set);
    expect(sets).toEqual([
      expect.objectContaining({ state: "failed", error: "App Store Connect appScreenshots delete failed: 409 The screenshot set cannot be changed now." }),
      expect.objectContaining({ state: "untouched" }),
    ]);
    expect(mutations()).toEqual(["DELETE /appScreenshots/old-a"]);
  });

  it("reports a set failed when its creation is rejected, and changes nothing else", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.sets = [];
    mock.asc.fail = [{ method: "POST", path: "/appScreenshotSets" }];

    const { output, exitCode } = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, dependencies());

    expect(exitCode).toBe(1);
    expect(output).toContain("IOS en-US APP_IPHONE_61: upload hero, save-fast, stay-organized (replaces 0 current): failed (App Store Connect appScreenshotSets create failed: 409 The screenshot set cannot be changed now.)");
    expect(output).toContain("IOS de-DE APP_IPHONE_61: upload hero-de (replaces 0 current): untouched");
    expect(mutations()).toEqual(["POST /appScreenshotSets"]);
  });

  it("reports a set partial when an upload part times out", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.stallUpload = "shot-1/1";

    const { output, exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath },
      storeSpecsPath,
      { ...dependencies(), requestTimeoutMs: 500 },
    );

    expect(exitCode).toBe(1);
    expect(output).toContain("(replaces 2 current): partial (App Store Connect screenshot upload failed: network error (timeout))");
    expect(mock.asc.calls).not.toContain("PATCH /appScreenshots/shot-1");
    expectNoSecrets(output);
  });

  it("reports a set partial when processing does not finish in time", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.neverComplete.add("shot-1");

    const { output, exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath },
      storeSpecsPath,
      { ...dependencies(), processingTimeoutMs: 30 },
    );

    expect(exitCode).toBe(1);
    expect(output).toContain(": partial (App Store Connect did not finish processing a screenshot in time)");
    expect(output).toMatch(/Replaced 0 of 2 screenshot sets$/);
  });

  it("reports an unreadable 2xx body without quoting it", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.garble = "/appStoreVersions";
    const error = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, dependencies())
      .catch((caught: Error) => caught);
    expect((error as Error).message).toBe("App Store Connect appStoreVersions list failed: unreadable response");
  });
});
