// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { CheckCommandDependencies } from "./check-command.js";
import type { ExportCommandDependencies } from "./export-command.js";
import { closeSessionOnAbort, exportBundle, exportScreenToPng } from "./export.js";
import { collectRenderedLayoutIssues, createRenderBrowserSession } from "./render-driver.js";
import { startRenderHost, type StartRenderHost } from "./render-host-server.js";
import { publishFileSafely } from "./safe-file-publisher.js";

/**
 * Cancellation for MCP renders. The export and check runners take their render host, browser session,
 * and publisher as dependencies, so the MCP layer wraps those with the request's abort signal instead
 * of growing a second code path: a cancelled call closes its browser at once, stops its render host,
 * never publishes a file, and lets the caller wait until its abandoned render work has settled.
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
 * The request signal with the cancellation error as its abort reason, for the shared export code,
 * which follows the platform convention of rejecting with `signal.reason`.
 */
function cancellationSignal(signal: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const abort = () => controller.abort(cancellationError(signal));
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  return controller.signal;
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
 * The runner stops awaiting a render as soon as the cancelled host "exits", so `pending` collects every
 * render it started (single screens and bundles). Each one closes its browser on abort and then rejects;
 * the caller waits for all of them to settle before the next render starts, so renders still run one at
 * a time and no abandoned work outlives the call.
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
  const renderSignal = cancellationSignal(signal);
  function tracked<T>(render: Promise<T>): Promise<T> {
    const settled = render.then(() => undefined, () => undefined);
    pending.add(settled);
    void settled.then(() => pending.delete(settled));
    return render;
  }
  return {
    ...base,
    startWebServer: abortableRenderHost(base?.startWebServer ?? defaultRenderHost, signal),
    exportScreenToPng: (options) => {
      throwIfCancelled(signal);
      return tracked(exportScreen({ ...options, signal: renderSignal }));
    },
    createRenderBrowserSession: async (options) => closeSessionOnAbort(await createSession(options), renderSignal),
    exportBundle: (options) => {
      throwIfCancelled(signal);
      return tracked(bundle({
        ...options,
        signal: renderSignal,
        publicationGuard: <T>(publishBundle: () => Promise<T>): Promise<T> => {
          throwIfCancelled(signal);
          return options.publicationGuard(publishBundle);
        },
      }));
    },
    publishFileSafely: (options) => {
      throwIfCancelled(signal);
      return publish(options);
    },
  };
}
