// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { APP_STORE_CONNECT_API_ROOT, EDITABLE_VERSION_STATES } from "./app-store-connect-client.js";
import { API_ROOT, client, json, rejection, scriptedFetch } from "./app-store-connect-client-test-support.js";
import { decode } from "./app-store-connect-test-support.js";

describe("createAppStoreConnectClient", () => {
  it("defaults to the fixed production API root", () => {
    expect(APP_STORE_CONNECT_API_ROOT).toBe("https://api.appstoreconnect.apple.com");
  });

  it("lists editable versions with the platform and state filters", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => json({
      data: [
        { id: "ver-1", attributes: { versionString: "1.2", appVersionState: "PREPARE_FOR_SUBMISSION" } },
        { id: "ver-2" },
      ],
    }));

    await expect(client(fetchImpl).listEditableVersions("app/1", "IOS")).resolves.toEqual([
      { id: "ver-1", versionString: "1.2", state: "PREPARE_FOR_SUBMISSION" },
      { id: "ver-2", versionString: "", state: "" },
    ]);

    const [request] = requests;
    const url = new URL(request!.url);
    expect(url.origin).toBe(API_ROOT);
    expect(url.pathname).toBe("/v1/apps/app%2F1/appStoreVersions");
    expect(url.searchParams.get("filter[platform]")).toBe("IOS");
    expect(url.searchParams.get("filter[appVersionState]")).toBe(EDITABLE_VERSION_STATES.join(","));
    expect(url.searchParams.get("limit")).toBe("200");
    expect(request!.method).toBe("GET");
    expect(request!.headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(request!.headers).not.toHaveProperty("content-type");
    expect(request!.body).toBeUndefined();
    expect(request!.signal).toBeInstanceOf(AbortSignal);
  });

  it("maps localizations, screenshot sets and screenshots, treating missing data as empty", async () => {
    const { fetchImpl, requests } = scriptedFetch(
      () => json({ data: [{ id: "loc-1", attributes: { locale: "en-US" } }, { id: "loc-2" }] }),
      () => json({ data: [{ id: "set-1", attributes: { screenshotDisplayType: "APP_IPHONE_67" } }, { id: "set-2" }] }),
      () => json({ data: [{ id: "shot-1", attributes: { fileName: "a.png" } }] }),
      () => json({}),
      () => new Response(null, { status: 200 }),
    );
    const asc = client(fetchImpl);

    await expect(asc.listLocalizations("ver 1")).resolves.toEqual([
      { id: "loc-1", locale: "en-US" },
      { id: "loc-2", locale: "" },
    ]);
    await expect(asc.listScreenshotSets("loc-1")).resolves.toEqual([
      { id: "set-1", displayType: "APP_IPHONE_67" },
      { id: "set-2", displayType: "" },
    ]);
    await expect(asc.listScreenshots("set-1")).resolves.toEqual([{ id: "shot-1" }]);
    await expect(asc.listScreenshots("set-2")).resolves.toEqual([]);
    await expect(asc.listLocalizations("ver-2")).resolves.toEqual([]);

    expect(requests.map(({ url }) => url.slice(API_ROOT.length))).toEqual([
      "/v1/appStoreVersions/ver%201/appStoreVersionLocalizations?limit=200",
      "/v1/appStoreVersionLocalizations/loc-1/appScreenshotSets?limit=200",
      "/v1/appScreenshotSets/set-1/appScreenshots?limit=200",
      "/v1/appScreenshotSets/set-2/appScreenshots?limit=200",
      "/v1/appStoreVersions/ver-2/appStoreVersionLocalizations?limit=200",
    ]);
  });

  it("creates a screenshot set with a JSON body and returns its id", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => json({ data: { id: "set-9" } }, 201));

    await expect(client(fetchImpl).createScreenshotSet("loc-1", "APP_IPHONE_67")).resolves.toBe("set-9");

    const [request] = requests;
    expect(request!.method).toBe("POST");
    expect(request!.url).toBe(`${API_ROOT}/v1/appScreenshotSets`);
    expect(request!.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(request!.body as string)).toEqual({
      data: {
        type: "appScreenshotSets",
        attributes: { screenshotDisplayType: "APP_IPHONE_67" },
        relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: "loc-1" } } },
      },
    });
  });

  it("rejects a created screenshot set without an id", async () => {
    const { fetchImpl } = scriptedFetch(() => json({ data: { id: 42 } }, 201));
    await expect(client(fetchImpl).createScreenshotSet("loc-1", "APP_IPHONE_67"))
      .rejects.toThrow("App Store Connect appScreenshotSets create returned no id");
  });

  it("deletes a screenshot by its encoded id and accepts an empty 204 body", async () => {
    const { fetchImpl, requests } = scriptedFetch(() => new Response(null, { status: 204 }));

    await expect(client(fetchImpl).deleteScreenshot("shot/1?x")).resolves.toBeUndefined();

    expect(requests[0]!.method).toBe("DELETE");
    expect(requests[0]!.url).toBe(`${API_ROOT}/v1/appScreenshots/shot%2F1%3Fx`);
  });

  describe("bearer token", () => {
    it("reuses one token until a minute before expiry, then issues a new one", async () => {
      let nowMs = 1_700_000_000_000;
      const ok = () => json({ data: [] });
      const { fetchImpl, requests } = scriptedFetch(ok, ok, ok, ok);
      const asc = client(fetchImpl, { now: () => nowMs });

      await asc.listLocalizations("v");
      nowMs += (15 * 60 - 61) * 1000;
      await asc.listLocalizations("v");
      nowMs += 1000;
      await asc.listLocalizations("v");
      await asc.listLocalizations("v");

      const tokens = requests.map(({ headers }) => headers.authorization);
      expect(tokens[1]).toBe(tokens[0]);
      expect(tokens[2]).not.toBe(tokens[0]);
      expect(tokens[3]).toBe(tokens[2]);
      const claims = decode(tokens[2]!.slice("Bearer ".length).split(".")[1]!);
      expect(claims.iat).toBe(Math.floor(nowMs / 1000));
    });
  });

  describe("failures", () => {
    it("reports the status and the first error detail, marked as responded", async () => {
      const { fetchImpl } = scriptedFetch(() => json({
        errors: [{ title: "Forbidden", detail: "The API key in the request is not allowed." }, { detail: "second" }],
      }, 403));
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe(
        "App Store Connect appStoreVersionLocalizations list failed: 403 The API key in the request is not allowed.",
      );
      expect(error.responded).toBe(true);
    });

    it("falls back to the error title and caps long details at 500 characters", async () => {
      const titled = scriptedFetch(() => json({ errors: [{ title: "Conflict", detail: 7 }] }, 409));
      expect((await rejection(client(titled.fetchImpl).deleteScreenshot("s"))).message)
        .toBe("App Store Connect appScreenshots delete failed: 409 Conflict");

      const long = scriptedFetch(() => json({ errors: [{ detail: "x".repeat(2_000) }] }, 422));
      const message = (await rejection(client(long.fetchImpl).deleteScreenshot("s"))).message;
      expect(message).toBe(`App Store Connect appScreenshots delete failed: 422 ${"x".repeat(500)}`);
    });

    it("reports only the status for a non-JSON or detail-less error body", async () => {
      const html = scriptedFetch(() => new Response("<html>gateway</html>", { status: 502 }));
      const error = await rejection(client(html.fetchImpl).listScreenshots("set"));
      expect(error.message).toBe("App Store Connect appScreenshots list failed: 502");
      expect(error.responded).toBe(true);

      const empty = scriptedFetch(() => json({ errors: [] }, 500));
      expect((await rejection(client(empty.fetchImpl).listScreenshots("set"))).message)
        .toBe("App Store Connect appScreenshots list failed: 500");
    });

    it("treats an unparseable success body as an unknown outcome without quoting it", async () => {
      const body = "{\"data\": SECRET-LOOKING-BODY";
      const { fetchImpl } = scriptedFetch(() => new Response(body, { status: 200 }));
      const error = await rejection(client(fetchImpl).createScreenshotSet("loc", "APP_IPHONE_67"));
      expect(error.message).toBe("App Store Connect appScreenshotSets create failed: unreadable response");
      expect(error.message).not.toContain("SECRET");
      expect(error.responded).toBe(false);
    });

    it("treats a success body that times out while reading as an unknown outcome", async () => {
      const { fetchImpl } = scriptedFetch(() => new Response(new ReadableStream({
        pull() {
          throw new DOMException("The operation timed out.", "TimeoutError");
        },
      }), { status: 200 }));
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (timeout)");
      expect(error.responded).toBe(false);
    });

    it("reports a network failure by its code without the host", async () => {
      const { fetchImpl } = scriptedFetch(() => {
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNREFUSED asc.invalid:443"), { code: "ECONNREFUSED" }),
        });
      });
      const error = await rejection(client(fetchImpl).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (ECONNREFUSED)");
      expect(error.message).not.toContain("asc.invalid");
      expect(error.responded).toBe(false);
    });

    it("reports a network failure without a code generically", async () => {
      const { fetchImpl } = scriptedFetch(() => {
        throw new TypeError("fetch failed");
      });
      expect((await rejection(client(fetchImpl).listLocalizations("v"))).message)
        .toBe("App Store Connect appStoreVersionLocalizations list failed: network error");
    });

    it("aborts a stalled request after the configured timeout", async () => {
      const { fetchImpl } = scriptedFetch(({ signal }) => new Promise<Response>((_resolve, reject) => {
        signal!.addEventListener("abort", () => reject(signal!.reason as Error), { once: true });
      }));
      const error = await rejection(client(fetchImpl, { timeoutMs: 20 }).listLocalizations("v"));
      expect(error.message).toBe("App Store Connect appStoreVersionLocalizations list failed: network error (timeout)");
      expect(error.responded).toBe(false);
    });
  });
});
