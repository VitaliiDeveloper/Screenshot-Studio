// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { API_ROOT, client, json, rejection, scriptedFetch } from "./app-store-connect-client-test-support.js";

describe("createAppStoreConnectClient", () => {
  describe("uploadScreenshot", () => {
    const png = Buffer.from(Array.from({ length: 10 }, (_, index) => index));

    function reserved(operations: unknown) {
      return () => json({ data: { id: "shot-1", attributes: { uploadOperations: operations } } }, 201);
    }

    it("reserves, uploads each part without the API token, and commits with the MD5 checksum", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([
          { method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 6,
            requestHeaders: [{ name: "Content-Type", value: "image/png" }] },
          { method: "PUT", url: "https://assets.invalid/part-2", offset: 6, length: 4 },
        ]),
        () => new Response("ok", { status: 200 }),
        () => new Response(null, { status: 200 }),
        () => json({ data: { id: "shot-1" } }),
      );

      await expect(client(fetchImpl).uploadScreenshot("set-1", "01.png", png)).resolves.toBe("shot-1");

      const [reserve, part1, part2, commit] = requests;
      expect(reserve!.method).toBe("POST");
      expect(reserve!.url).toBe(`${API_ROOT}/v1/appScreenshots`);
      expect(JSON.parse(reserve!.body as string)).toEqual({
        data: {
          type: "appScreenshots",
          attributes: { fileName: "01.png", fileSize: 10 },
          relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: "set-1" } } },
        },
      });

      expect(part1!.url).toBe("https://assets.invalid/part-1");
      expect(part1!.method).toBe("PUT");
      expect(part1!.headers).toEqual({ "Content-Type": "image/png" });
      expect(Buffer.from(part1!.body as Uint8Array)).toEqual(png.subarray(0, 6));
      expect(part2!.headers).toEqual({});
      expect(Buffer.from(part2!.body as Uint8Array)).toEqual(png.subarray(6, 10));
      for (const part of [part1!, part2!]) {
        expect(JSON.stringify(part.headers).toLowerCase()).not.toContain("authorization");
        expect(part.signal).toBeInstanceOf(AbortSignal);
      }

      expect(commit!.method).toBe("PATCH");
      expect(commit!.url).toBe(`${API_ROOT}/v1/appScreenshots/shot-1`);
      expect(JSON.parse(commit!.body as string)).toEqual({
        data: {
          type: "appScreenshots",
          id: "shot-1",
          attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(png).digest("hex") },
        },
      });
    });

    it("rejects a reservation without upload operations before uploading anything", async () => {
      const missing = scriptedFetch(() => json({ data: { id: "shot-1", attributes: {} } }, 201));
      await expect(client(missing.fetchImpl).uploadScreenshot("set-1", "01.png", png))
        .rejects.toThrow("App Store Connect appScreenshots reserve returned no upload operations");
      expect(missing.requests).toHaveLength(1);

      const withoutId = scriptedFetch(() => json({ data: { attributes: { uploadOperations: [] } } }, 201));
      await expect(client(withoutId.fetchImpl).uploadScreenshot("set-1", "01.png", png))
        .rejects.toThrow("App Store Connect appScreenshots reserve returned no upload operations");
      expect(withoutId.requests).toHaveLength(1);
    });

    it("stops at a rejected part, reports only its status, and never commits", async () => {
      let drained = false;
      const { fetchImpl, requests } = scriptedFetch(
        reserved([
          { method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 5 },
          { method: "PUT", url: "https://assets.invalid/part-2", offset: 5, length: 5 },
        ]),
        () => new Response(new ReadableStream({
          pull(controller) {
            controller.enqueue(new TextEncoder().encode("<Error>SignatureDoesNotMatch</Error>"));
            controller.close();
            drained = true;
          },
        }), { status: 403 }),
      );

      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect screenshot upload failed: 403");
      expect(error.message).not.toContain("SignatureDoesNotMatch");
      expect(error.responded).toBe(true);
      expect(requests).toHaveLength(2);
      expect(drained).toBe(true);
    });

    it("reports a part that gets no response as an unknown outcome", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => {
          throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        },
      );
      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect screenshot upload failed: network error (ECONNRESET)");
      expect(error.responded).toBe(false);
      expect(requests).toHaveLength(2);
    });

    it("still fails on a rejected part whose body cannot be drained", async () => {
      const { fetchImpl } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => new Response(new ReadableStream({
          pull() {
            throw new Error("socket closed");
          },
        }), { status: 500 }),
      );
      expect((await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png))).message)
        .toBe("App Store Connect screenshot upload failed: 500");
    });

    it("surfaces a failed commit after every part uploaded", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        reserved([{ method: "PUT", url: "https://assets.invalid/part-1", offset: 0, length: 10 }]),
        () => new Response(null, { status: 200 }),
        () => json({ errors: [{ detail: "Checksum mismatch" }] }, 409),
      );
      const error = await rejection(client(fetchImpl).uploadScreenshot("set-1", "01.png", png));
      expect(error.message).toBe("App Store Connect appScreenshots commit failed: 409 Checksum mismatch");
      expect(error.responded).toBe(true);
      expect(requests.map(({ method }) => method)).toEqual(["POST", "PUT", "PATCH"]);
    });
  });

  describe("waitForProcessing", () => {
    function delivery(state: string, errors?: Array<{ code?: string; description?: string }>) {
      return () => json({ data: { id: "shot-1", attributes: { assetDeliveryState: { state, errors } } } });
    }

    it("returns once processing completes, polling in between", async () => {
      const { fetchImpl, requests } = scriptedFetch(
        delivery("AWAITING_UPLOAD"),
        delivery("UPLOAD_COMPLETE"),
        delivery("COMPLETE"),
      );
      await expect(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot/1")).resolves.toBeUndefined();
      expect(requests).toHaveLength(3);
      for (const request of requests) {
        expect(request.method).toBe("GET");
        expect(request.url).toBe(`${API_ROOT}/v1/appScreenshots/shot%2F1`);
      }
    });

    it("keeps polling while the delivery state is absent", async () => {
      const { fetchImpl, requests } = scriptedFetch(() => json({ data: { id: "shot-1" } }), delivery("COMPLETE"));
      await expect(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot-1")).resolves.toBeUndefined();
      expect(requests).toHaveLength(2);
    });

    it("reports Apple's processing errors, preferring descriptions over codes", async () => {
      const { fetchImpl } = scriptedFetch(delivery("FAILED", [
        { code: "IMAGE_TOO_SMALL", description: "The image is too small." },
        { code: "IMAGE_ALPHA_NOT_ALLOWED" },
        {},
      ]));
      const error = await rejection(client(fetchImpl).waitForProcessing("shot-1"));
      expect(error.message).toBe(
        "App Store Connect could not process a screenshot: The image is too small.; IMAGE_ALPHA_NOT_ALLOWED",
      );
      expect(error.responded).toBe(true);
    });

    it("reports a failure without reasons and caps long reasons at 500 characters", async () => {
      const bare = scriptedFetch(delivery("FAILED"));
      expect((await rejection(client(bare.fetchImpl).waitForProcessing("shot-1"))).message)
        .toBe("App Store Connect could not process a screenshot");

      const long = scriptedFetch(delivery("FAILED", [{ description: "y".repeat(800) }]));
      expect((await rejection(client(long.fetchImpl).waitForProcessing("shot-1"))).message)
        .toBe(`App Store Connect could not process a screenshot: ${"y".repeat(500)}`);
    });

    it("gives up after the processing timeout", async () => {
      let nowMs = 0;
      const pending = () => {
        nowMs += 400;
        return json({ data: { id: "shot-1", attributes: { assetDeliveryState: { state: "UPLOAD_COMPLETE" } } } });
      };
      const { fetchImpl, requests } = scriptedFetch(pending, pending, pending, pending);
      const error = await rejection(client(fetchImpl, {
        now: () => nowMs,
        pollIntervalMs: 0,
        processingTimeoutMs: 1_000,
      }).waitForProcessing("shot-1"));
      expect(error.message).toBe("App Store Connect did not finish processing a screenshot in time");
      expect(error.responded).toBe(true);
      expect(requests).toHaveLength(3);
    });

    it("propagates a read failure while polling", async () => {
      const { fetchImpl } = scriptedFetch(delivery("UPLOAD_COMPLETE"), () => json({}, 503));
      const error = await rejection(client(fetchImpl, { pollIntervalMs: 0 }).waitForProcessing("shot-1"));
      expect(error.message).toBe("App Store Connect appScreenshots read failed: 503");
    });
  });
});
