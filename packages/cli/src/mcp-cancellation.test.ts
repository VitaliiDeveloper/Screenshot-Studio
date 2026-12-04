// SPDX-License-Identifier: Apache-2.0
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExportCommandDependencies } from "./export-command.js";
import { cleanupMcpTests, connect, projectFolder, textOf } from "./mcp-test-support.js";
import type { RenderBrowserSession } from "./render-driver.js";

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupMcpTests();
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function fakeServer() {
  return { url: "http://127.0.0.1:4000", exited: new Promise<Error>(() => undefined), stop: vi.fn(async () => undefined) };
}

/** Starts a tool call that the returned controller can cancel; the client then rejects at once. */
function cancellableCall(client: Client, name: string, args: Record<string, unknown>) {
  const controller = new AbortController();
  const result = client.callTool({ name, arguments: args }, undefined, { signal: controller.signal }) as Promise<CallToolResult>;
  return { controller, result };
}

const exportedFiles = (dir: string) => readdir(join(dir, "export")).catch(() => [] as string[]);

describe("cancellation", () => {
  it("closes the check browser and stops the render host when a rendered check is cancelled", async () => {
    const { projectPath } = await projectFolder();
    const server = fakeServer();
    const started = deferred();
    let received: AbortSignal | undefined;
    const collect = vi.fn((_options: unknown, session: { signal?: AbortSignal } = {}) => new Promise<never>((_resolve, reject) => {
      received = session.signal;
      started.resolve();
      session.signal?.addEventListener("abort", () => reject(new Error("browser closed")), { once: true });
    }));
    const client = await connect({
      project: projectPath,
      dependencies: { prepareRender: vi.fn(async () => "chromium" as const), check: { startWebServer: vi.fn(async () => server), collectRenderedLayoutIssues: collect } },
    });

    const { controller, result } = cancellableCall(client, "check_project", { render: true });
    await started.promise;
    controller.abort("user pressed stop");
    await expect(result).rejects.toThrow();
    await vi.waitFor(() => expect(server.stop).toHaveBeenCalledOnce());
    expect(received?.aborted).toBe(true);
  });

  it("stops a bundle export between screens, closes its browser once, and publishes nothing", async () => {
    const { dir, projectPath } = await projectFolder();
    const server = fakeServer();
    const close = vi.fn(async () => undefined);
    const session: RenderBrowserSession = { renderScreenToPng: vi.fn(async () => Buffer.from("png")), close };
    const started = deferred();
    const publish = vi.fn(async () => "export/bundle.zip");
    let stopped = false;
    let guardError: unknown;
    const exportBundle = vi.fn<NonNullable<ExportCommandDependencies["exportBundle"]>>(async (options) => {
      started.resolve();
      while (!options.shouldStop?.()) await new Promise((resolve) => setTimeout(resolve, 5));
      stopped = true;
      try {
        return await options.publicationGuard(publish);
      } catch (error) {
        guardError = error;
        throw error;
      }
    });
    const client = await connect({
      project: projectPath,
      dependencies: {
        prepareRender: vi.fn(async () => "chromium" as const),
        export: { startWebServer: vi.fn(async () => server), createRenderBrowserSession: vi.fn(async () => session), exportBundle },
      },
    });

    const { controller, result } = cancellableCall(client, "export_screenshots", {});
    await started.promise;
    controller.abort();
    await expect(result).rejects.toThrow();
    await vi.waitFor(() => expect(server.stop).toHaveBeenCalledOnce());
    expect(stopped).toBe(true);
    expect(guardError).toMatchObject({ name: "AbortError", message: expect.stringMatching(/^Cancelled by the client/) });
    expect(publish).not.toHaveBeenCalled();
    // Closed on abort, and the runner's own cleanup close reuses that.
    expect(close).toHaveBeenCalledOnce();
    expect(await exportedFiles(dir)).toEqual([]);
  });

  it("abandons a cancelled single-screen render, publishes nothing, and holds the next render until it ends", async () => {
    const { dir, projectPath } = await projectFolder();
    const server = fakeServer();
    const firstRender = deferred<Buffer>();
    const exportScreenToPng = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>()
      .mockImplementationOnce(() => firstRender.promise)
      .mockResolvedValue(Buffer.from("png"));
    const client = await connect({
      project: projectPath,
      dependencies: { prepareRender: vi.fn(async () => "chromium" as const), export: { startWebServer: vi.fn(async () => server), exportScreenToPng } },
    });

    const { controller, result } = cancellableCall(client, "export_screenshots", { screen: "hero" });
    await vi.waitFor(() => expect(exportScreenToPng).toHaveBeenCalledOnce());
    controller.abort();
    await expect(result).rejects.toThrow();
    await vi.waitFor(() => expect(server.stop).toHaveBeenCalledOnce());

    const next = client.callTool({ name: "export_screenshots", arguments: { screen: "hero" } }) as Promise<CallToolResult>;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(exportScreenToPng).toHaveBeenCalledOnce();
    firstRender.resolve(Buffer.from("png"));
    const second = await next;
    expect(second.isError, textOf(second)).toBeFalsy();
    expect(exportScreenToPng).toHaveBeenCalledTimes(2);
    expect(await exportedFiles(dir)).toHaveLength(1);
  });

  it("never starts a render that was cancelled while it waited for its turn", async () => {
    const { projectPath } = await projectFolder();
    const firstRender = deferred<Buffer>();
    const exportScreenToPng = vi.fn<NonNullable<ExportCommandDependencies["exportScreenToPng"]>>()
      .mockImplementationOnce(() => firstRender.promise);
    const prepareRender = vi.fn(async () => "chromium" as const);
    const client = await connect({
      project: projectPath,
      dependencies: { prepareRender, export: { startWebServer: vi.fn(async () => fakeServer()), exportScreenToPng } },
    });

    const first = client.callTool({ name: "export_screenshots", arguments: { screen: "hero" } }) as Promise<CallToolResult>;
    await vi.waitFor(() => expect(exportScreenToPng).toHaveBeenCalledOnce());
    const queued = cancellableCall(client, "export_screenshots", { screen: "hero" });
    queued.controller.abort();
    await expect(queued.result).rejects.toThrow();
    firstRender.resolve(Buffer.from("png"));
    expect((await first).isError).toBeFalsy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(prepareRender).toHaveBeenCalledOnce();
    expect(exportScreenToPng).toHaveBeenCalledOnce();
  });
});
