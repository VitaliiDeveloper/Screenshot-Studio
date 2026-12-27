// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import type { MicrosoftStoreSubmission } from "./microsoft-store-client.js";
import { replaceSubmissionScreenshots } from "./microsoft-store-upload-command.js";
import {
  CLIENT,
  run,
  STORE_ID,
  storeSpecsPath,
  TENANT,
  setupMicrosoftStoreMock,
} from "./microsoft-store-upload-command-test-support.js";
import { createStoreCredentialStore } from "./store-credentials.js";
import { rejectOtherStoreFlags, runUploadCommand } from "./upload-command.js";

const { store, submission, fixture, dependencies, expectNoSecrets } = setupMicrosoftStoreMock();

describe("runMicrosoftStoreUploadCommand", () => {
  it("replaces the touched slot in one committed submission, keeping everything else, without leaking credentials", async () => {
    const { projectPath, credentialsPath, locale } = await fixture();
    const deps = dependencies({ MICROSOFT_STORE_CREDENTIALS_PATH: credentialsPath });

    const output = await run({ project: projectPath, json: "true" }, deps);

    expect(store.calls).toEqual([
      "token",
      "GET /",
      "GET /submissions/pub-1",
      "POST /submissions",
      "PUT /submissions/sub-2",
      "PUT blob block",
      "PUT blob blocklist",
      "POST /submissions/sub-2/commit",
      "GET /submissions/sub-2/status",
      "GET /submissions/sub-2/status",
    ]);
    expect(store.blobHeaders.every((headers) => headers.authorization === undefined)).toBe(true);

    const [update] = store.updates;
    const expected = submission("sub-2");
    expect({ ...update, listings: undefined }).toEqual({ ...expected, listings: undefined });
    expect(update!.listings!["de-de"]).toEqual(expected.listings!["de-de"]);
    expect(update!.listings!["en-us"]!.baseListing).toEqual({
      ...expected.listings!["en-us"]!.baseListing,
      images: [
        { fileName: "old-1.png", fileStatus: "PendingDelete", id: "en-us-shot-1", imageType: "Screenshot", description: "Main page" },
        { fileName: "old-2.png", fileStatus: "PendingDelete", id: "en-us-shot-2", imageType: "Screenshot" },
        { fileName: "logo.png", fileStatus: "Uploaded", id: "en-us-logo", imageType: "StoreLogoSquare" },
        { fileName: "en-us-Screenshot-01.png", fileStatus: "PendingUpload", imageType: "Screenshot" },
        { fileName: "en-us-Screenshot-02.png", fileStatus: "PendingUpload", imageType: "Screenshot" },
      ],
    });

    const zip = await JSZip.loadAsync(store.blob!);
    expect(Object.keys(zip.files)).toEqual(["en-us-Screenshot-01.png", "en-us-Screenshot-02.png"]);
    expect(await zip.file("en-us-Screenshot-01.png")!.async("string")).toBe("png-0");
    expect(await zip.file("en-us-Screenshot-02.png")!.async("string")).toBe("png-1");

    const report = JSON.parse(output);
    expect(report).toMatchObject({
      store: "microsoft",
      storeId: STORE_ID,
      dryRun: false,
      committed: true,
      submission: { id: "sub-2", status: "PreProcessing", targetPublishMode: "Manual" },
      untouchedListings: ["de-de"],
    });
    expect(report.locales).toEqual([{
      listing: "en-us",
      projectLocale: locale,
      slots: [{
        imageType: "Screenshot",
        upload: [
          { screenId: "win-one", screenName: "Windows one", sizeId: "4k" },
          { screenId: "win-two", screenName: "Windows two", sizeId: "4k" },
        ],
        replace: [{ id: "en-us-shot-1" }, { id: "en-us-shot-2" }],
      }],
    }]);
    expect(deps.exportBundle.mock.calls[0]![0].entries.map(({ relativePath }) => relativePath))
      .toEqual(["en-us/Screenshot/01.png", "en-us/Screenshot/02.png"]);
    expectNoSecrets(output);
  });

  it("prints the plan for --dry-run without credentials, rendering or network", async () => {
    const { projectPath } = await fixture();
    const deps = dependencies();

    const output = await run({ project: projectPath, "dry-run": "true" }, deps);

    expect(output).toMatch(/^Microsoft Store 9NBLGGH4R315 \(layout default\)\nen Screenshot: upload win-one, win-two \(replaces every current image\)\n/);
    expect(output).toMatch(/Locales are matched to the store listings at upload time; other listings are untouched\n/);
    expect(output).toMatch(/Dry run: Partner Center was not contacted$/);
    expect(store.calls).toEqual([]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("refuses under the agent marker, even with --dry-run", async () => {
    const { projectPath, credentialsPath } = await fixture();
    for (const flags of [{ "dry-run": "true" }, {}] as Array<Record<string, string>>) {
      await expect(run(
        { project: projectPath, ...flags },
        dependencies({ SCREENSHOT_STUDIO_AGENT: "1", MICROSOFT_STORE_CREDENTIALS_PATH: credentialsPath }),
      )).rejects.toThrow(/human-only action and does not run in an agent session \(SCREENSHOT_STUDIO_AGENT is set\)/);
    }
    expect(store.calls).toEqual([]);
  });

  it("requires the Store ID and a credentials path, and rejects key flags of other stores", async () => {
    const missing = await fixture(null);
    await expect(run({ project: missing.projectPath, "dry-run": "true" }, dependencies()))
      .rejects.toThrow("This project has no Microsoft Store ID; set it with: screenshots publishing set --microsoft-store-id <id>");
    const { projectPath } = await fixture();
    await expect(run({ project: projectPath }, dependencies()))
      .rejects.toThrow("Set MICROSOFT_STORE_CREDENTIALS_PATH to the Microsoft Store credentials JSON path, or pass --credentials <path>");
    await expect(run({ project: projectPath, "service-account": "key.json" }, dependencies()))
      .rejects.toThrow("--service-account applies only to upload --store google");
    expect(() => rejectOtherStoreFlags({ store: "google", credentials: "c.json" })).toThrow("--credentials applies only to upload --store microsoft");
    await expect(runUploadCommand({ project: projectPath, store: "amazon" }, storeSpecsPath, { env: {} }))
      .rejects.toThrow('Unsupported store "amazon"; use --store google, --store apple or --store microsoft');
    expect(store.calls).toEqual([]);
  });

  it("stops at a rejected token request before rendering", async () => {
    const { projectPath, root } = await fixture();
    const wrong = join(root, "wrong.json");
    await writeFile(wrong, JSON.stringify({ tenantId: TENANT, clientId: CLIENT, clientSecret: "another-fake-secret" }));
    const deps = dependencies();
    const error = await run({ project: projectPath, credentials: wrong }, deps).catch((caught: Error) => caught);
    expect((error as Error).message).toBe("Azure AD token request failed: 401 AADSTS7000215: Invalid client secret provided.");
    expect((error as Error).message).not.toContain("another-fake-secret");
    expect(store.calls).toEqual(["token"]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("stops before rendering when the project changes after it was planned", async () => {
    const { projectPath, credentialsPath } = await fixture();
    const deps = dependencies();
    const prepareRender = async () => writeFile(projectPath, `${await readFile(projectPath, "utf8")}\n`);

    await expect(run({ project: projectPath, credentials: credentialsPath }, { ...deps, prepareRender }))
      .rejects.toThrow("nothing was rendered or changed on the store");

    expect(deps.exportBundle).not.toHaveBeenCalled();
    expect(store.calls).toEqual(["token", "GET /", "GET /submissions/pub-1"]);
  });

  it("reads the saved key but changes the store only after a confirmation", async () => {
    const { projectPath, credentialsPath, root } = await fixture();
    const keys = createStoreCredentialStore(root);
    await keys.setMicrosoft(await readFile(credentialsPath, "utf8"));
    const flags = { project: projectPath };
    const confirm = vi.fn<(plan: string) => Promise<boolean>>(async () => false);

    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys } }))
      .rejects.toThrow(/interactive terminal.*pass --credentials or MICROSOFT_STORE_CREDENTIALS_PATH/);
    expect(store.calls).toEqual([]);

    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys, confirm } }))
      .rejects.toThrow("Upload cancelled; nothing was changed on the Microsoft Store.");
    expect(confirm.mock.calls[0]![0]).toBe([
      "Microsoft Store 9NBLGGH4R315 (layout default)",
      "en-us Screenshot: upload win-one, win-two (replaces 2 current)",
      "Untouched listings: de-de",
      "After certification the submission is published per its publish mode: Manual",
    ].join("\n"));
    expect(store.calls).toEqual(["token", "GET /", "GET /submissions/pub-1"]);

    confirm.mockResolvedValue(true);
    await expect(run(flags, { ...dependencies(), savedKeys: { store: keys, confirm } }))
      .resolves.toMatch(/Committed submission sub-2 with 2 screenshots; Partner Center status: PreProcessing$/);

    confirm.mockClear();
    await run({ ...flags, credentials: credentialsPath }, { ...dependencies(), savedKeys: { store: keys, confirm } });
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("replaceSubmissionScreenshots", () => {
  it("drops never-uploaded images of a touched slot and leaves the input untouched", () => {
    const input: MicrosoftStoreSubmission = {
      listings: {
        "en-us": {
          baseListing: {
            images: [
              { fileName: "a.png", fileStatus: "PendingUpload", imageType: "XboxScreenshot" },
              { fileName: "b.png", fileStatus: "Uploaded", id: "b", imageType: "XboxScreenshot" },
              { fileName: "c.png", fileStatus: "Uploaded", id: "c", imageType: "Screenshot" },
            ],
          },
        },
      },
    };
    const before = structuredClone(input);
    const next = replaceSubmissionScreenshots(input, {
      locales: [{
        listing: "en-us",
        projectLocale: "en",
        slots: [{ imageType: "XboxScreenshot", replace: [], upload: [{ screenId: "x", screenName: "X", sizeId: "full-hd", relativePath: "en-us/XboxScreenshot/01.png" }] }],
      }],
      untouchedListings: [],
      entries: [],
      skipped: [],
    });
    expect(next.listings!["en-us"]!.baseListing!.images).toEqual([
      { fileName: "b.png", fileStatus: "PendingDelete", id: "b", imageType: "XboxScreenshot" },
      { fileName: "c.png", fileStatus: "Uploaded", id: "c", imageType: "Screenshot" },
      { fileName: "en-us-XboxScreenshot-01.png", fileStatus: "PendingUpload", imageType: "XboxScreenshot" },
    ]);
    expect(input).toEqual(before);
  });
});
