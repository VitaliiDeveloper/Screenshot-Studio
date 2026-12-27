// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { run, setupMicrosoftStoreMock } from "./microsoft-store-upload-command-test-support.js";

const { store, fixture, dependencies, expectNoSecrets } = setupMicrosoftStoreMock();

describe("runMicrosoftStoreUploadCommand", () => {
  it("refuses an app with an in-progress submission or without a published one, before rendering", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.pending = "sub-open";
    const deps = dependencies();
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(
      "Microsoft Store app 9NBLGGH4R315 already has an in-progress submission (sub-open); commit or delete it in Partner Center, then upload again.\nNothing was changed on the Microsoft Store.",
    );
    store.pending = null;
    store.lastPublished = null;
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(/has no published submission/);
    expect(store.calls).not.toContain("POST /submissions");
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("stops before rendering when a planned locale has no store listing", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.listings = ["de-de"];
    const deps = dependencies();
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps))
      .rejects.toThrow(/^Microsoft Store has no listing for locale "en"; add the language to the app in Partner Center first$/);
    expect(store.calls).toEqual(["token", "GET /", "GET /submissions/pub-1"]);
    expect(deps.exportBundle).not.toHaveBeenCalled();
  });

  it("deletes the submission when the update or the archive upload fails", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "PUT", path: "/submissions/sub-2", status: 400, body: { code: "InvalidParameterValue", message: "listings is invalid" } }];
    const update = await run({ project: projectPath, credentials: credentialsPath }, dependencies()).catch((caught: Error) => caught);
    expect((update as Error).message).toBe(
      "Microsoft Store update submission failed: 400 InvalidParameterValue: listings is invalid\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");

    store.calls = [];
    store.fail = [{ method: "PUT", path: "blob block" }];
    const upload = await run({ project: projectPath, credentials: credentialsPath }, dependencies()).catch((caught: Error) => caught);
    expect((upload as Error).message).toBe(
      "Azure Storage Put Block failed: 500 InternalError\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls).not.toContain("POST /submissions/sub-2/commit");
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
    expectNoSecrets((upload as Error).message);
  });

  it("deletes the submission when its listings differ from the published ones", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.createdListings = ["en-gb", "de-de"];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "The new submission's listings differ from the published submission's; review the listings in Partner Center\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    store.calls = [];
    store.createdListings = ["de-de"];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow(/^Microsoft Store has no listing for locale "en".*\nThe submission was deleted/);
    expect(store.calls).not.toContain("PUT /submissions/sub-2");
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
  });

  it("says when the failed submission cannot be deleted", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "PUT", path: "/submissions/sub-2" }, { method: "DELETE", path: "/submissions/sub-2", status: 409, body: { code: "InvalidState", message: "Cannot delete" } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "Microsoft Store update submission failed: 500 ServiceError: Backend error\nThe live listing is unchanged, but the in-progress submission sub-2 could not be deleted (Microsoft Store delete submission failed: 409 InvalidState: Cannot delete); delete it in Partner Center before uploading again.",
    );
  });

  it("deletes a rejected commit, but calls a commit without a response unknown", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.fail = [{ method: "POST", path: "/commit", status: 409, body: { code: "InvalidState", message: "Not committable" } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow(/commit submission failed: 409 InvalidState: Not committable\nThe submission was deleted/);
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");

    store.fail = [];
    store.calls = [];
    const deps = dependencies();
    deps.fetch = (async (input: string | URL | Request, init?: RequestInit) => String(input).endsWith("/commit")
      ? Promise.reject(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }))
      : fetch(input, init)) as typeof fetch;
    const error = await run({ project: projectPath, credentials: credentialsPath }, deps).catch((caught: Error) => caught);
    expect((error as Error).message).toBe(
      "Microsoft Store commit submission failed: network error (ECONNRESET)\nThe commit outcome of submission sub-2 is unknown; check Partner Center before uploading again.",
    );
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  it("deletes a submission whose commit fails and reports the reasons", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "CommitFailed", statusDetails: { errors: [{ code: "MissingFiles", details: "en-us-Screenshot-01.png is missing" }], warnings: [] } }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies())).rejects.toThrow(
      "Microsoft Store rejected submission sub-2: MissingFiles: en-us-Screenshot-01.png is missing\nThe submission was deleted; nothing changed on the Microsoft Store.",
    );
    expect(store.calls.at(-1)).toBe("DELETE /submissions/sub-2");
  });

  it("reports the outcome unknown when the commit does not finish in time", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "CommitStarted" }];
    const deps = { ...dependencies(), pollIntervalMs: 1000, commitTimeoutMs: 5000 };
    await expect(run({ project: projectPath, credentials: credentialsPath }, deps)).rejects.toThrow(
      "Microsoft Store submission sub-2 is still CommitStarted\nThe commit outcome of submission sub-2 is unknown; check Partner Center before uploading again.",
    );
    expect(deps.sleep).toHaveBeenCalledTimes(5);
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  it("reports a committed submission that fails later without deleting it", async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.statuses = [{ status: "PreProcessingFailed" }];
    await expect(run({ project: projectPath, credentials: credentialsPath }, dependencies()))
      .rejects.toThrow("Microsoft Store submission sub-2 was committed and is now PreProcessingFailed; review it in Partner Center.");
    expect(store.calls).not.toContain("DELETE /submissions/sub-2");
  });

  // The update and the cleanup delete both stall for the whole 1.5 s request timeout, so 3 s of the
  // default 5 s budget is deliberate waiting.
  it("times out a stalled request and deletes the submission", { timeout: 15_000 }, async () => {
    const { projectPath, credentialsPath } = await fixture();
    store.stall = "/submissions/sub-2";
    await expect(run({ project: projectPath, credentials: credentialsPath }, { ...dependencies(), requestTimeoutMs: 1500 }))
      .rejects.toThrow(/^Microsoft Store update submission failed: network error \(timeout\)\nThe live listing is unchanged, but the in-progress submission sub-2 could not be deleted/);
  });
});
