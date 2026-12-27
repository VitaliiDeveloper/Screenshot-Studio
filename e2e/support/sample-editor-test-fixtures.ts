// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, beforeEach } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { sampleProjectPath, useEditorSession } from "./editor-session.js";

type SampleLayout = {
  screens: Array<{ id: string; elements: Array<{
    id: string;
    x: number;
    y: number;
    width: number;
    name?: string;
    color?: string;
    shadow?: unknown;
  }> }>;
};

/**
 * One editor session whose tests each start from the unmodified sample project. `project()` reads
 * the persisted first layout and `heroLayer(id)` one element of its first (Hero) screen.
 */
export function useSampleEditor(tempPrefix: string) {
  const editor = useEditorSession(tempPrefix);
  const project = (): SampleLayout => {
    const root = JSON.parse(readFileSync(editor.projectFile, "utf8")) as { layouts: SampleLayout[] };
    return root.layouts[0]!;
  };
  const heroLayer = (id: string) => project().screens[0]!.elements.find((element) => element.id === id);

  // The shipped sample has iPhone and iPad rows, so `]` has a next size to reach.
  beforeEach(() => writeFileSync(editor.projectFile, readFileSync(sampleProjectPath, "utf8")));

  afterEach(() => editor.closePage());

  return { editor, project, heroLayer };
}
