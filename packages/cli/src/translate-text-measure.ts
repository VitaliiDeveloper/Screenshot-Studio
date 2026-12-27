// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { collectCheckReport, type CheckReport } from "./check-command.js";
import { renderThroughEditor } from "./render-through-editor.js";

/** Measures text with the shared renderer and returns the `check --render` report for one layout. */
export type MeasureLayoutText = (layoutId: string) => Promise<CheckReport>;

function parseCheckReport(output: string): CheckReport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    throw new Error(output.trim() || "The editor did not return a check report");
  }
  const report = parsed as Partial<CheckReport> | null;
  if (!report || typeof report.textMeasured !== "boolean" || !Array.isArray(report.issues)) {
    throw new Error("The editor returned an unexpected check report");
  }
  return report as CheckReport;
}

/**
 * The text measurement `import --render` uses: the same `check --render` the CLI runs, through the
 * editor's render inbox inside an editor run (agent sandboxes cannot render) and through the CLI's
 * own render host in a terminal. Either way the shared renderer measures; there is no second path.
 */
export function createTextMeasure(options: {
  projectPath: string;
  storeSpecsPath: string;
  inbox?: string;
  prepareRender?: () => Promise<void>;
}): { prepare: () => Promise<void>; measure: MeasureLayoutText } {
  const inbox = options.inbox;
  if (inbox) {
    // The editor owns its renderer; there is nothing to set up on this side.
    return {
      prepare: async () => {},
      measure: async (layoutId) => {
        const { output } = await renderThroughEditor("check", { render: "true", json: "true", layout: layoutId }, inbox);
        return parseCheckReport(output);
      },
    };
  }
  return {
    prepare: async () => { await options.prepareRender?.(); },
    measure: async (layoutId) => {
      const { report } = await collectCheckReport({ project: options.projectPath, layout: layoutId, render: "true" }, options.storeSpecsPath);
      return report;
    },
  };
}
