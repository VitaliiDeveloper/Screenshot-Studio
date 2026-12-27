// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkReport } from "./translate-test-support.js";
import { createTextMeasure } from "./translate-text-measure.js";

const mocks = vi.hoisted(() => ({
  collectCheckReport: vi.fn(),
  renderThroughEditor: vi.fn(),
}));
vi.mock("./check-command.js", () => ({ collectCheckReport: mocks.collectCheckReport }));
vi.mock("./render-through-editor.js", () => ({ renderThroughEditor: mocks.renderThroughEditor }));

beforeEach(() => {
  mocks.collectCheckReport.mockReset();
  mocks.renderThroughEditor.mockReset();
});

describe("createTextMeasure", () => {
  it("routes the measurement through the editor's render inbox inside an editor run", async () => {
    mocks.renderThroughEditor.mockResolvedValue({ output: JSON.stringify(checkReport([])), exitCode: 0 });
    const prepareRender = vi.fn(async () => {});
    const { prepare, measure } = createTextMeasure({ projectPath: "/p/app-store-screenshots.json", storeSpecsPath: "/specs.json", inbox: "/inbox", prepareRender });
    await prepare();
    expect(await measure("default")).toMatchObject({ textMeasured: true, issues: [] });
    expect(mocks.renderThroughEditor).toHaveBeenCalledWith("check", { render: "true", json: "true", layout: "default" }, "/inbox");
    expect(prepareRender).not.toHaveBeenCalled();
    expect(mocks.collectCheckReport).not.toHaveBeenCalled();
  });

  it("surfaces an editor error instead of a parse failure", async () => {
    mocks.renderThroughEditor.mockResolvedValue({ output: "The editor could not render this project", exitCode: 2 });
    const { measure } = createTextMeasure({ projectPath: "/p", storeSpecsPath: "/s", inbox: "/inbox" });
    await expect(measure("default")).rejects.toThrow("The editor could not render this project");
    mocks.renderThroughEditor.mockResolvedValue({ output: "{\"ok\":true}", exitCode: 0 });
    await expect(measure("default")).rejects.toThrow(/unexpected check report/);
  });

  it("runs check --render with the CLI's own render host in a terminal", async () => {
    mocks.collectCheckReport.mockResolvedValue({ report: checkReport([]), notes: [] });
    const prepareRender = vi.fn(async () => {});
    const { prepare, measure } = createTextMeasure({ projectPath: "/p/app-store-screenshots.json", storeSpecsPath: "/specs.json", prepareRender });
    await prepare();
    expect(prepareRender).toHaveBeenCalledOnce();
    expect(mocks.collectCheckReport).not.toHaveBeenCalled();
    expect(await measure("main")).toMatchObject({ textMeasured: true });
    expect(prepareRender).toHaveBeenCalledOnce();
    expect(mocks.collectCheckReport).toHaveBeenCalledWith(
      { project: "/p/app-store-screenshots.json", layout: "main", render: "true" },
      "/specs.json",
    );
    expect(mocks.renderThroughEditor).not.toHaveBeenCalled();
  });
});
