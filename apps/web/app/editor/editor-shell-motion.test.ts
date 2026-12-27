// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pageSource = readFileSync(new URL("./editor-workspace.tsx", import.meta.url), "utf8");
const leftPanelSource = readFileSync(
  new URL("../../components/LeftPanel.tsx", import.meta.url),
  "utf8",
);
const canvasTransitionsSource = readFileSync(
  new URL("../../components/canvas-viewport/use-canvas-transitions.ts", import.meta.url),
  "utf8",
);

describe("editor side-panel motion integration", () => {
  it("keeps both motion shells mounted and drives them from existing state", () => {
    expect(pageSource).toContain(
      'import { EditorSidePanel } from "@web/components/editor-shell/EditorSidePanel";',
    );
    expect(pageSource).toContain('<EditorSidePanel side="left" open={panel !== null}>');
    expect(pageSource).toContain('<EditorSidePanel side="right" open={inspectorOpen}>');
    expect(pageSource).not.toContain("{panel ? (");
    expect(pageSource).not.toContain("{inspectorOpen ? (");
  });

  it("retains the last left-panel content while its shell closes", () => {
    expect(pageSource).toContain(
      'const [lastPanel, setLastPanel] = useState<WorkspacePanel>("structure");',
    );
    expect(pageSource).toContain("const setPanel = useCallback((next: WorkspacePanel | null) => {");
    expect(pageSource).toContain("setPanelState(next);");
    expect(pageSource).toContain("if (next) setLastPanel(next);");
    expect(pageSource).not.toContain("if (panel) setLastPanel(panel);");
    expect(pageSource).toContain("const leftPanel = panel ?? lastPanel;");
    expect(pageSource).toContain("panel={leftPanel}");
  });

  it("lets the shared shell own width and positioning", () => {
    expect(leftPanelSource).toContain(
      '"flex h-full w-full shrink-0 flex-col overflow-hidden border-r',
    );
    expect(leftPanelSource).not.toContain("absolute inset-y-0 left-15");
    expect(pageSource).toContain('className="!w-full"');
  });

  it("preserves canvas inset state instead of coupling it to animation presence", () => {
    expect(pageSource).toContain("leftInset={layout.overlay && panel ? SIDE_PANEL_WIDTH : 0}");
    expect(pageSource).toContain(
      "rightInset={layout.overlay && inspectorOpen ? SIDE_PANEL_WIDTH : 0}",
    );
  });

  it("installs structural canvas fits before paint", () => {
    expect(canvasTransitionsSource).toMatch(
      /useLayoutEffect\(\(\) => \{\n {4}if \(lastFitLayoutRef\.current === fitLayoutKey\) return;[\s\S]*? {4}fit\(\);\n {2}\}, \[fit, fitLayoutKey\]\);/,
    );
    expect(canvasTransitionsSource).not.toMatch(
      /lastFitLayoutRef\.current === fitLayoutKey[\s\S]*?requestAnimationFrame\(fit\)/,
    );
  });
});
