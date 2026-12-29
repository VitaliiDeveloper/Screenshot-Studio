// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ChildProcess } from "node:child_process";
import { errorText } from "@screenshot-studio/core/storage";
import {
  killProcessTree,
  spawnAgentProcess,
  type AgentDefinition,
} from "./agents.server.js";
import { AgentCommandError, type AgentCommand } from "./agent-command.server.js";
import { boundedEvent, readBoundedLines } from "./agent-output-limits.server.js";
import type { SettledRun } from "./agent-run-verdict.server.js";
import type {
  AgentAdapter,
  AgentDoneStatus,
  AgentEvent,
  AgentRun,
  AgentRunRequest,
} from "./agent-session.server.js";

const STDERR_LIMIT = 64 * 1024;

/** The agent's CLI could not be spawned, although its readiness probe had passed. */
export class AgentLaunchError extends Error {}

export function launchRun(
  definition: AgentDefinition,
  adapter: AgentAdapter,
  request: AgentRunRequest,
  options: {
    projectDir: string;
    sandbox?: AgentCommand;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    settle: (status: AgentDoneStatus) => Promise<SettledRun>;
    release: () => void;
  },
): AgentRun {
  if (request.mode === "concepts" && !options.sandbox) throw new AgentLaunchError("Comparison requires isolation");
  const normalizer = adapter.normalizer();
  let controller!: ReadableStreamDefaultController<AgentEvent>;
  let streamOpen = true;
  let ended = false;
  let stderr = "";

  const events = new ReadableStream<AgentEvent>({
    start(streamController) {
      controller = streamController;
    },
    cancel() {
      streamOpen = false;
      cancel();
    },
  });
  let child: ChildProcess;
  try {
    child = spawnAgentProcess(definition.binary, adapter.args(request), {
      sandbox: options.sandbox,
      cwd: options.projectDir,
      env: options.env,
      input: request.message,
    });
  } catch (error) {
    // Missing since the readiness probe, or a launcher that cannot start without a shell. The
    // reason may name local paths, so the client gets a fixed message.
    if (!(error instanceof AgentCommandError)) throw error;
    throw new AgentLaunchError(`${definition.name} could not be started`);
  }
  if (child.pid === undefined) {
    // Node reports the failed spawn in a later `error` event, which must not go unhandled.
    child.once("error", () => undefined);
    throw new AgentLaunchError(`${definition.name} could not be started`);
  }

  function close(next: AgentEvent[]): void {
    if (streamOpen) {
      for (const event of next) controller.enqueue(event);
    }
    // The project slot stays taken until the verdict is in, so no second run starts on an unchecked file.
    options.release();
    if (streamOpen) controller.close();
    streamOpen = false;
  }

  async function finish(done: Extract<AgentEvent, { type: "done" }>): Promise<void> {
    try {
      const settled = await options.settle(done.status);
      close([settled.result, { ...done, status: settled.status }]);
    } catch (error) {
      close([
        { type: "error", code: "failed", message: `The project could not be verified after the run: ${errorText(error)}`, resets: null },
        { ...done, status: "failed" },
      ]);
    }
  }

  function emit(next: AgentEvent[]): void {
    for (const event of next) {
      if (ended) return;
      if (event.type !== "done") {
        if (streamOpen) controller.enqueue(boundedEvent(event));
        continue;
      }
      ended = true;
      clearTimeout(timer);
      // On Windows taskkill completes asynchronously. On POSIX a detached group can outlive Stop.
      void killProcessTree(child).then(() => finish(event));
    }
  }
  function cancel(): void {
    emit([{ type: "done", status: "cancelled", summary: null, durationMs: null }]);
  }

  const timer = setTimeout(() => emit([
    { type: "error", code: "timeout", message: "The agent run timed out", resets: null },
    { type: "done", status: "failed", summary: null, durationMs: null },
  ]), options.timeoutMs);
  if (child.stdout) readBoundedLines(child.stdout, (line) => emit(normalizer.line(line)));
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_LIMIT);
  });
  child.once("error", () => emit(normalizer.end({ code: null, stderr })));
  child.once("close", (code) => emit(normalizer.end({ code, stderr })));
  return { events, cancel };
}
