// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProjectMigrationDialog } from "./ProjectMigrationDialog.js";

// Vitest compiles the Next.js-preserved JSX with the classic runtime for this Node-only render.
Object.assign(globalThis, { React });

describe("ProjectMigrationDialog", () => {
  it("names both versions and every step, and promises nothing is written before the update", () => {
    const markup = renderToStaticMarkup(React.createElement(ProjectMigrationDialog, {
      notice: {
        projectId: "project-1",
        revision: '"revision-0"',
        message: "This project uses schema version 0.",
        plan: {
          fromVersion: 0,
          toVersion: 2,
          steps: [
            { from: 0, to: 1, description: "Rename meta.title to meta.name" },
            { from: 1, to: 2, description: "Move text styles into fragments" },
          ],
        },
      },
      onUpdated: vi.fn(),
      onLeave: vi.fn(),
    }));

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain("Update project file");
    expect(markup).toContain("This project was saved in schema version 0. This version of Screenshot Studio opens version 2.");
    expect(markup).toContain("<li>Version 0 to 1: Rename meta.title to meta.name</li>");
    expect(markup).toContain("Move text styles into fragments");
    expect(markup).toContain("The file stays exactly as it is until you choose Update project.");
    expect(markup).toContain("screenshots migrate --dry-run");
    expect(markup).toContain("Back to Projects");
    expect(markup).toContain(">Update project</button>");
  });
});
