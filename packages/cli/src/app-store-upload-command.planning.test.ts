// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { APP_ID } from "./app-store-connect-test-support.js";
import { runAppStoreUploadCommand } from "./app-store-upload-command.js";
import { addScreens, MAC_SCREEN, storeSpecsPath, setupAppStoreUploadFixture } from "./app-store-upload-command-test-support.js";

const { mock, fixture, dependencies, mutations } = setupAppStoreUploadFixture();

describe("runAppStoreUploadCommand", () => {
  it("stops with the list and changes nothing when the editable version is ambiguous or missing", async () => {
    const { projectPath, keyPath } = await fixture();
    const flags = { project: projectPath, store: "apple", "key-path": keyPath };
    mock.asc.versions.push({ id: "ver-2", versionString: "1.3", appVersionState: "DEVELOPER_REJECTED" });
    const deps = dependencies();
    await expect(runAppStoreUploadCommand(flags, storeSpecsPath, deps)).rejects.toThrow(
      /^IOS has several editable versions: 1\.2 \(PREPARE_FOR_SUBMISSION\), 1\.3 \(DEVELOPER_REJECTED\); pass --version <string>\nNothing was changed on App Store Connect\.$/,
    );
    await expect(runAppStoreUploadCommand({ ...flags, version: "2.0" }, storeSpecsPath, deps)).rejects.toThrow(
      /^IOS has no editable version 2\.0; editable: 1\.2 \(PREPARE_FOR_SUBMISSION\), 1\.3 \(DEVELOPER_REJECTED\)\n/,
    );
    expect(deps.exportBundle).not.toHaveBeenCalled();

    mock.asc.versions = [{ id: "ver-9", versionString: "1.1", appVersionState: "READY_FOR_DISTRIBUTION" }];
    await expect(runAppStoreUploadCommand(flags, storeSpecsPath, deps))
      .rejects.toThrow(/^IOS has no editable version; create one in App Store Connect first\nNothing was changed/);
    expect(mutations()).toEqual([]);

    mock.asc.versions = [
      { id: "ver-1", versionString: "1.2", appVersionState: "PREPARE_FOR_SUBMISSION" },
      { id: "ver-2", versionString: "1.3", appVersionState: "DEVELOPER_REJECTED" },
    ];
    const { exitCode } = await runAppStoreUploadCommand({ ...flags, version: "1.3" }, storeSpecsPath, deps);
    expect(exitCode).toBe(0);
    expect(mock.asc.calls).toContain("GET /appStoreVersions/ver-2/appStoreVersionLocalizations");
  });

  it("selects a version per App Store platform and stops when the Mac app has none", async () => {
    const { projectPath, keyPath } = await fixture();
    await addScreens(projectPath, MAC_SCREEN);
    const deps = dependencies();

    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, deps))
      .rejects.toThrow(/^MAC_OS has no editable version; create one in App Store Connect first\nNothing was changed/);
    expect(mock.asc.versionQueries.map((query) => query.get("filter[platform]"))).toEqual(["IOS", "MAC_OS"]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
    expect(mutations()).toEqual([]);
  });

  it("picks each platform's only editable version, uses --version only where a platform has several, and replaces sets on both", async () => {
    const { projectPath, keyPath } = await fixture();
    await addScreens(projectPath, MAC_SCREEN);
    mock.asc.versions.push(
      { id: "ver-2", versionString: "1.3", appVersionState: "READY_FOR_REVIEW" },
      { id: "ver-mac", versionString: "5.0", appVersionState: "PREPARE_FOR_SUBMISSION", platform: "MAC_OS" },
    );

    const { output, exitCode } = await runAppStoreUploadCommand(
      { project: projectPath, store: "apple", "key-path": keyPath, version: "1.3", json: "true" },
      storeSpecsPath,
      dependencies(),
    );

    expect(exitCode).toBe(0);
    const report = JSON.parse(output);
    expect(report.versions).toEqual([
      { platform: "IOS", versionString: "1.3", state: "READY_FOR_REVIEW" },
      { platform: "MAC_OS", versionString: "5.0", state: "PREPARE_FOR_SUBMISSION" },
    ]);
    expect(report.locales.map(({ platform, locale, sets }: { platform: string; locale: string; sets: Array<{ displayType: string; state: string }> }) =>
      `${platform} ${locale} ${sets.map(({ displayType, state }) => `${displayType}=${state}`).join(",")}`)).toEqual([
      "IOS en-US APP_IPHONE_61=replaced",
      "IOS de-DE APP_IPHONE_61=replaced",
      "MAC_OS en-US APP_DESKTOP=replaced",
    ]);
    expect(mock.asc.calls).toContain("GET /appStoreVersions/ver-2/appStoreVersionLocalizations");
    expect(mock.asc.calls).toContain("GET /appStoreVersions/ver-mac/appStoreVersionLocalizations");
    expect(mock.asc.sets.filter(({ displayType }) => displayType === "APP_DESKTOP")).toEqual([
      expect.objectContaining({ localization: "ver-mac-loc-en" }),
    ]);
  });

  it("uploads the lead size of a shared display type and lists the other size as skipped", async () => {
    const { projectPath, keyPath } = await fixture();
    await addScreens(
      projectPath,
      { id: "pad", name: "Pad", device: "ipad", artboard: { width: 1032, height: 1376 } },
      { id: "pad-129", name: "Pad 12.9", device: "ipad", storeTargetId: "12.9", artboard: { width: 1024, height: 1366 } },
    );
    const reason = "12.9 (2048x2732) and 13 (2064x2752) both fill APP_IPAD_PRO_3GEN_129, which takes one size; 13 is uploaded";

    const dry = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "dry-run": "true" }, storeSpecsPath, dependencies());
    expect(dry.output).toContain("IOS en-US APP_IPAD_PRO_3GEN_129: upload pad (replaces every current screenshot)");
    expect(dry.output).toContain(`Skipped 1, apple/ipad 12.9: ${reason}`);

    const deps = dependencies();
    const { output, exitCode } = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath, json: "true" }, storeSpecsPath, deps);
    expect(exitCode).toBe(0);
    expect(JSON.parse(output).skipped).toEqual(expect.arrayContaining([
      { screenId: "pad-129", platform: "apple", device: "ipad", sizeId: "12.9", reason },
    ]));
    expect(deps.exportBundle.mock.calls[0]![0].entries.map(({ screen }) => screen.id)).not.toContain("pad-129");
    expect(mock.asc.screenshots.get("set-en-ipad")).toHaveLength(1);
  });

  it("stops before rendering when a planned locale has no localization", async () => {
    const { projectPath, keyPath } = await fixture();
    mock.asc.localizations = [{ id: "loc-en", locale: "en-US" }];
    const deps = dependencies();
    await expect(runAppStoreUploadCommand({ project: projectPath, store: "apple", "key-path": keyPath }, storeSpecsPath, deps)).rejects.toThrow(
      /^App Store Connect has no localization for de-DE \(IOS 1\.2\); add the language in App Store Connect first\nNothing was changed/,
    );
    expect(deps.exportBundle).not.toHaveBeenCalled();
    expect(mutations()).toEqual([]);
  });

  it("prints the plan for --dry-run without credentials, rendering or network", async () => {
    const { projectPath } = await fixture();
    const deps = { ...dependencies(), env: {} };

    const { output, exitCode } = await runAppStoreUploadCommand({ project: projectPath, store: "apple", "dry-run": "true" }, storeSpecsPath, deps);

    expect(exitCode).toBe(0);
    expect(output.split("\n")).toEqual([
      `App Store Connect app ${APP_ID} (layout default)`,
      "IOS en-US APP_IPHONE_61: upload hero, save-fast, stay-organized (replaces every current screenshot)",
      "IOS de-DE APP_IPHONE_61: upload hero-de (replaces every current screenshot)",
      "Skipped 1, apple/iphone duo-inner: The App Store Connect API has no display type for iPhone Duo screenshots",
      "Dry run: App Store Connect was not contacted",
    ]);
    expect(mock.asc.calls).toEqual([]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });
});
