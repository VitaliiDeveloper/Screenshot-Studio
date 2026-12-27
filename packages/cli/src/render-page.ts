// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { renderScreen, textOverflows } from "@screenshot-studio/core/engine";
import { registerProjectFonts } from "@screenshot-studio/core/fonts";
import { loadProjectImages } from "@screenshot-studio/core/assets";
import type { MissingImageIssue, ProjectIssue } from "@screenshot-studio/core/validation";
import { collectLayoutIssues, missingImagesOnScreen } from "@screenshot-studio/core/validation";
import builtInFontFaces from "@screenshot-studio/core/fonts/built-in-fonts.css";
import type { RenderInput } from "./render-host.js";

/**
 * The one browser render page (docs/architecture.md §3). `render-page-build.mjs` bundles this
 * entry; every `/render` host serves that bundle, so the editor's export, agent renders, and the
 * CLI all paint through identical code.
 *
 * Readiness contract: `window.__stageReady` is set to `true` ONLY after the embedded fonts AND
 * the screenshot images have resolved and the stage has drawn — never before — so a screenshot
 * can never capture a frame that fell back to a system font or a half-loaded image.
 */

declare global {
  interface Window {
    __stageReady?: boolean;
    __renderError?: string;
    /** Returns a PNG data URL of the current stage at the given pixelRatio. */
    __exportPng?: (pixelRatio: number) => string;
    /** The core Issues engine for the layout, measured with the fonts and images this stage loaded. */
    __collectIssues?: (exportScales?: Record<string, number>) => ProjectIssue[];
    /** The missing-image issues that show in the rendered screen, for the images this stage loaded. */
    __missingImages?: () => MissingImageIssue[];
  }
}

function readInput(): RenderInput {
  const element = document.getElementById("render-input");
  if (!element?.textContent) throw new Error("Render input is missing");
  return JSON.parse(element.textContent) as RenderInput;
}

async function render(container: HTMLDivElement): Promise<void> {
  const { project, layoutId, screenId, projectPath } = readInput();

  const style = document.createElement("style");
  style.textContent = builtInFontFaces;
  document.head.append(style);

  // Fonts AND images must resolve before the first paint: a screenshot must never
  // be captured half-loaded, just like the font must never fall back.
  const resolveAsset = (assetUrl: string) =>
    `/api/asset?project=${encodeURIComponent(projectPath)}&path=${encodeURIComponent(assetUrl)}`;
  const [, images] = await Promise.all([
    registerProjectFonts(project.fonts, resolveAsset),
    loadProjectImages(project, layoutId, resolveAsset),
  ]);

  const stage = renderScreen(container, project, layoutId, screenId, images);

  window.__exportPng = (pixelRatio: number) => stage.toDataURL({ pixelRatio, mimeType: "image/png" });
  // Same checks as the editor's Issues; lazy so export renders never measure every layer.
  window.__collectIssues = (exportScales) => collectLayoutIssues(project, layoutId, {
    imageMissing: (assetUrl) => !images.has(assetUrl),
    imageSize: (assetUrl) => images.get(assetUrl),
    exportScale: exportScales ? (screen) => exportScales[screen.id] : undefined,
    textOverflows: (element, screen) => textOverflows(element, screen.direction),
  });
  window.__missingImages = () => missingImagesOnScreen(project, layoutId, screenId, (assetUrl) => !images.has(assetUrl));
  window.__stageReady = true;
}

const container = document.querySelector<HTMLDivElement>("[data-render-stage]");
if (container) {
  render(container).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    window.__renderError = message;
    const main = document.createElement("main");
    main.dataset.renderError = "render-failed";
    main.textContent = message;
    container.replaceWith(main);
  });
}
