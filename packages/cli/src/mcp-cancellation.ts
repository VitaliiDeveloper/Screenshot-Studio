// SPDX-License-Identifier: Apache-2.0
import type { CheckCommandDependencies } from "./check-command.js";
import type { ExportCommandDependencies } from "./export-command.js";
import { exportBundle, exportScreenToPng } from "./export.js";
import { collectRenderedLayoutIssues, createRenderBrowserSession, type RenderBrowserSession } from "./render-driver.js";
import { startRenderHost, type StartRenderHost } from "./render-host-server.js";
import { publishFileSafely } from "./safe-file-publisher.js";

/**
 * Cancellation for MCP renders. The export and check runners take their render host, browser session,
 * and publisher as dependencies, so the MCP layer wraps those with the request's abort signal instead
 * of growing a second code path: a cancelled call stops at the next step, closes its browser, stops its
 * render host, and never publishes a file.
 */

export function cancellationError(signal: AbortSignal): Error {
  const reason = typeof signal.reason === "string" && signal.reason ? `: ${signal.reason}` : "";
  const error = new Error(`Cancelled by the client${reason}`);
  error.name = "AbortError";
  return error;
}

export function throwIfCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw cancellationError(signal);
}

/**
 * Every render races the host's `exited` promise (`failWhenServerExits`), so resolving it on abort
 * fails the render at once, and the runner's own cleanup then stops the host.
 */
export function abortableRenderHost(start: StartRenderHost, signal: AbortSignal): StartRenderHost {
  return async (port, options) => {
    throwIfCancelled(signal);
    const server = await start(port, options);
    if (signal.aborted) {
      await server.stop();
      throw cancellationError(signal);
    }
    const cancelled = new Promise<Error>((resolve) => {
      signal.addEventListener("abort", () => resolve(cancellationError(signal)), { once: true });
    });
    return { url: server.url, exited: Promise.race([server.exited, cancelled]), stop: () => server.stop() };
  };
}

/** The runners' default host; it reads none of the options they pass, which only injected hosts use. */
const defaultRenderHost: StartRenderHost = (port) => startRenderHost(port);

/** Closes the browser on abort, once, however many times the runner closes it afterwards. */
function abortableSession(session: RenderBrowserSession, signal: AbortSignal): RenderBrowserSession {
  let closing: Promise<void> | undefined;
  function close(): Promise<void> {
    signal.removeEventListener("abort", onAbort);
    closing ??= session.close();
    return closing;
  }
  function onAbort(): void {
    void close().catch(() => undefined);
  }
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });
  return {
    renderScreenToPng: (options) => {
      throwIfCancelled(signal);
      return session.renderScreenToPng(options);
    },
    close,
  };
}

export function abortableCheck(base: CheckCommandDependencies | undefined, signal: AbortSignal): CheckCommandDependencies {
  const collect = base?.collectRenderedLayoutIssues ?? collectRenderedLayoutIssues;
  return {
    ...base,
    startWebServer: abortableRenderHost(base?.startWebServer ?? defaultRenderHost, signal),
    // The layout check is one page load; its own signal closes the browser mid-load.
    collectRenderedLayoutIssues: (options, session = {}) => collect(options, { ...session, signal }),
  };
}

/**
 * `pending` collects one-shot single-screen renders, which own a browser this layer cannot reach:
 * cancellation abandons the render (nothing is published), and the caller waits for it to settle
 * before the next render starts, so renders still run one at a time.
 */
export function abortableExport(
  base: ExportCommandDependencies | undefined,
  signal: AbortSignal,
  pending: Set<Promise<void>>,
): ExportCommandDependencies {
  const exportScreen = base?.exportScreenToPng ?? exportScreenToPng;
  const bundle = base?.exportBundle ?? exportBundle;
  const createSession = base?.createRenderBrowserSession ?? createRenderBrowserSession;
  const publish = base?.publishFileSafely ?? publishFileSafely;
  return {
    ...base,
    startWebServer: abortableRenderHost(base?.startWebServer ?? defaultRenderHost, signal),
    exportScreenToPng: (options) => {
      throwIfCancelled(signal);
      const render = exportScreen(options);
      const settled = render.then(() => undefined, () => undefined);
      pending.add(settled);
      void settled.then(() => pending.delete(settled));
      return render;
    },
    createRenderBrowserSession: async (options) => abortableSession(await createSession(options), signal),
    exportBundle: (options) => bundle({
      ...options,
      shouldStop: () => signal.aborted || (options.shouldStop?.() ?? false),
      publicationGuard: <T>(publishBundle: () => Promise<T>): Promise<T> => {
        throwIfCancelled(signal);
        return options.publicationGuard(publishBundle);
      },
    }),
    publishFileSafely: (options) => {
      throwIfCancelled(signal);
      return publish(options);
    },
  };
}
