// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { captureImportKey } from "@screenshot-studio/core/capture-import";
import { inspectPng } from "@screenshot-studio/core/export";
import type { CaptureRequest } from "./capture-arguments.js";
import type { CaptureSource, Placement } from "./capture-sources.js";
import type { PreparedTarget } from "./capture-target.js";
import { DeviceCaptureError, type CaptureContext } from "./device-capture.js";
import { importCaptureFiles, type ImportCapturesResult } from "./import-command.js";
import { publishFileSafely } from "./safe-file-publisher.js";

export interface CaptureCommandResult {
  output: string;
  warnings: string[];
}

interface Capture {
  relativePath: string;
  bytes: Uint8Array;
  line: string;
}

function importPath(placement: Placement, locale: string, name: string): string {
  return `${placement.platform}/${placement.device}/${locale}/${name}.png`;
}

/**
 * Two devices of one family would produce the same import path, and so the same capture key, for
 * every name. Import refuses that; saying so here keeps it from costing a round of captures. A
 * `--device` list is already distinct, so this catches families inferred from the devices.
 */
function assertDistinctPlacements(sources: readonly CaptureSource[]): void {
  const byPlacement = new Map<string, string>();
  for (const { label, placement } of sources) {
    const family = `${placement.platform}/${placement.device}`;
    const first = byPlacement.get(family);
    if (first !== undefined) {
      throw new DeviceCaptureError(
        `${first} and ${label} both capture as ${family}; one run imports one capture per family, locale, `
          + "and name. Capture them in separate runs under different --name values.",
      );
    }
    byPlacement.set(family, label);
  }
}

/** The raw copy is create-only; refusing up front keeps an earlier original from being replaced. */
async function assertRawPathsFree(raw: { root: string; display: string }, relativePaths: readonly string[]): Promise<void> {
  for (const relativePath of relativePaths) {
    const segments = relativePath.split("/");
    const exists = await lstat(join(raw.root, ...segments)).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
      throw error;
    });
    if (exists) {
      throw new Error(
        `--save-raw would replace ${join(raw.display, ...segments)}; choose another directory or move the existing file`,
      );
    }
  }
}

function appendNote(error: unknown, note: string): void {
  if (error instanceof Error) error.message = `${error.message}\n${note}`;
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function summarize(result: ImportCapturesResult, captureKeys: readonly string[]): string {
  if (!result.refresh) return `Imported ${plural(result.imported, "screenshot")}`;
  const { captures, references, unchanged, unmatched } = result.refresh;
  if (captureKeys.length === 1) {
    if (unmatched > 0) {
      return `No screen in this layout uses capture "${captureKeys[0]}"; nothing refreshed. Run without --refresh to add it.`;
    }
    if (unchanged > 0) return `Capture "${captureKeys[0]}" is unchanged; nothing refreshed`;
  }
  const parts = [`Refreshed ${plural(captures, "capture")} (${plural(references, "reference")})`];
  if (unchanged > 0) parts.push(`${unchanged} unchanged`);
  // Import warnings name each unused capture and how to add it.
  if (unmatched > 0) parts.push(`${unmatched} not used by any screen in this layout`);
  return parts.join("; ");
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Captures every name on every source, then imports the whole batch in one transaction, so a run
 * either adds all of its screens or none. With `--save-raw`, each original is published the moment
 * it is captured, so a later failure never loses a capture that was already taken.
 */
export async function captureAndImport(
  request: CaptureRequest,
  target: PreparedTarget,
  sources: readonly CaptureSource[],
  context: CaptureContext,
): Promise<CaptureCommandResult> {
  assertDistinctPlacements(sources);
  if (target.raw !== undefined) {
    await assertRawPathsFree(target.raw, request.names.flatMap((name) => (
      sources.map(({ placement }) => importPath(placement, request.locale, name))
    )));
  }
  const sleep = context.sleep ?? defaultSleep;
  const labels = sources.map(({ label }) => label).join(", ");
  const captures: Capture[] = [];
  try {
    for (const [index, name] of request.names.entries()) {
      if (request.delaySeconds !== undefined && request.delaySeconds > 0) {
        context.notify?.(
          `[${index + 1}/${request.names.length}] Show "${name}" on ${labels}; capturing in ${request.delaySeconds} s`,
        );
        await sleep(request.delaySeconds * 1000);
      }
      for (const source of sources) {
        const bytes = await source.capture();
        const relativePath = importPath(source.placement, request.locale, name);
        if (target.raw !== undefined) {
          await publishFileSafely({ root: target.raw.root, relativePath, bytes });
        }
        const { width, height } = inspectPng(Buffer.from(bytes));
        captures.push({ relativePath, bytes, line: `Captured ${source.label} as ${relativePath} (${width}×${height})` });
      }
    }
  } catch (error) {
    if (captures.length > 0) {
      appendNote(error, target.raw === undefined
        ? `Nothing was imported; the ${plural(captures.length, "capture")} taken before the failure ${captures.length === 1 ? "was" : "were"} discarded.`
        : `Nothing was imported; the ${plural(captures.length, "capture")} taken before the failure ${captures.length === 1 ? "is" : "are"} kept under ${target.raw.display}.`);
    }
    throw error;
  }

  let result: ImportCapturesResult;
  try {
    result = await importCaptureFiles({
      projectPath: target.projectPath,
      files: captures.map(({ relativePath, bytes }) => ({ relativePath, bytes })),
      layout: target.layoutId,
      ...(request.refresh ? { refresh: true } : {}),
    }, { storeSpecs: target.storeSpecs });
  } catch (error) {
    if (target.raw !== undefined) appendNote(error, `The original captures are kept under ${target.raw.display}.`);
    throw error;
  }
  const warnings = [...result.warnings];
  if (target.locales.length > 0 && !target.locales.includes(request.locale)) {
    warnings.unshift(
      `Locale "${request.locale}" is new in layout "${target.layoutName}" (it has ${target.locales.join(", ")})`,
    );
  }
  const captureKeys = request.names.flatMap((name) => sources.map(({ placement }) => (
    captureImportKey({ ...placement, locale: request.locale, filename: `${name}.png` })
  )));
  const lines = captures.map(({ line }) => line);
  if (target.raw !== undefined) {
    lines.push(`Kept ${plural(captures.length, "original")} under ${target.raw.display}`);
  }
  return { output: [...lines, summarize(result, captureKeys)].join("\n"), warnings };
}
