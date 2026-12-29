// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach, expect } from "vitest";
import type { Page } from "playwright";
import { readFileSync, writeFileSync } from "node:fs";
import { sampleProjectPath, useEditorSession } from "./editor-session.js";

type WorkspaceLayout = {
  screenSetPolicies?: Array<{
    platform: string;
    device: string;
    locale: string;
    mode: "independent" | "synchronized";
  }>;
  screens: Array<{
    id: string;
    name: string;
    platform: string;
    device: string;
    locale: string;
    variantOf?: string;
    storeTargetId?: string;
    artboard: { width: number; height: number };
    elements: Array<{ id: string; type: string; x: number; y: number; width: number; height: number }>;
  }>;
};

/** The sample reduced to its three isolated iPhone master screens, with no store-target variants. */
function writeWorkspaceBaseline(projectFile: string): void {
  const baseline = JSON.parse(readFileSync(sampleProjectPath, "utf8")) as {
    layouts: Array<{
      mode: "isolated" | "connected";
      screens: Array<{ platform: string; device: string; variantOf?: string; storeTargetId?: string }>;
    }>;
  };
  const layout = baseline.layouts[0]!;
  layout.screens = layout.screens.filter((screen) =>
    screen.platform === "apple"
    && screen.device === "iphone"
    && screen.variantOf === undefined
    && screen.storeTargetId === undefined,
  );
  layout.mode = "isolated";
  writeFileSync(projectFile, `${JSON.stringify(baseline, null, 2)}\n`);
}

/**
 * One editor session for a workspace test file. Every test starts from, and leaves behind, the
 * three-screen iPhone baseline; `project()` reads the persisted first layout.
 */
export function useWorkspaceEditor() {
  const editor = useEditorSession("workspace-e2e-", writeWorkspaceBaseline);
  const project = (): WorkspaceLayout => {
    const root = JSON.parse(readFileSync(editor.projectFile, "utf8")) as { layouts: WorkspaceLayout[] };
    return root.layouts[0]!;
  };

  beforeEach(() => {
    writeWorkspaceBaseline(editor.projectFile);
    expect(project().screens).toHaveLength(3);
  });

  afterEach(async () => {
    try {
      await editor.closePage();
    } finally {
      writeWorkspaceBaseline(editor.projectFile);
    }
  });

  return { editor, project };
}

export async function showInspector(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Inspect", exact: true }).click();
}
