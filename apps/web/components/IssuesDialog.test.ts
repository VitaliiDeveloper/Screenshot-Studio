// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTextElement, parseProject } from "@screenshot-studio/core/model";
import { DEFAULT_STORE_SPECS } from "@screenshot-studio/core/export";
import { collectLayoutIssues } from "@screenshot-studio/core/validation";

// Vitest compiles the Next.js-preserved JSX with the classic runtime for this Node-only render.
Object.assign(globalThis, { React });

const mockEditorState = vi.hoisted(() => ({ project: null as unknown }));

vi.mock("zustand", async (importOriginal) => ({
  ...await importOriginal<typeof import("zustand")>(),
  useStore: (_store: unknown, selector: (state: typeof mockEditorState) => unknown) => selector(mockEditorState),
}));

const { IssuesDialog } = await import("./IssuesDialog");

const project = parseProject({
  meta: { name: "T", schemaVersion: 1 },
  fonts: [{ family: "Noto Sans JP", source: "google", path: "assets/fonts/noto-sans-jp-400.ttf", weight: 400 }],
  preferredExportLayoutId: "default",
  layouts: [{
    id: "default",
    name: "Default",
    mode: "isolated",
    screens: [{
      id: "hero",
      name: "Hero",
      platform: "apple",
      device: "iphone",
      locale: "ja",
      artboard: { width: 1206, height: 2622 },
      background: { type: "solid", color: "#101827" },
      elements: [{ ...createTextElement({}), id: "title", content: "今日の予定", fontFamily: "Screenshot Studio Display" }],
    }],
  }],
});

function render(issues: ReturnType<typeof collectLayoutIssues>) {
  mockEditorState.project = project;
  return renderToStaticMarkup(React.createElement(IssuesDialog, {
    issues,
    specs: DEFAULT_STORE_SPECS,
    onGoTo: () => {},
    onReplaceImage: () => {},
    onClose: () => {},
  }));
}

describe("IssuesDialog footer", () => {
  it("names the font the Fix button applies instead of a placeholder", () => {
    const html = render(collectLayoutIssues(project, "default"));

    expect(html).toContain(">Use Noto Sans JP</button>");
    expect(html).toContain("Use Noto Sans JP sets the text layer in a font that draws all of its characters, on this screen only.");
    expect(html).not.toContain("[font]");
    expect(html).not.toContain("Fit text sets");
  });

  it("explains no Fix when the list offers none", () => {
    expect(render([])).not.toContain("on this screen only");
  });
});
