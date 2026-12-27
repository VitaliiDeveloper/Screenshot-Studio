// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  resolveCaptureAction,
  type AndroidCaptureAction,
  type IosCaptureAction,
} from "./capture-arguments.js";
import { captureAndImport, type CaptureCommandResult } from "./capture-batch.js";
import { formatListing, listDevices } from "./capture-device-listing.js";
import { androidSources, iosSources } from "./capture-sources.js";
import { prepareTarget } from "./capture-target.js";
import { SimulatorUnsupportedError, type CaptureContext } from "./device-capture.js";

export {
  CAPTURE_USAGE,
  MAX_CAPTURE_DELAY_SECONDS,
  resolveCaptureAction,
  type CaptureAction,
} from "./capture-arguments.js";
export type { CaptureCommandResult } from "./capture-batch.js";

async function captureIos(
  action: IosCaptureAction,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  // Refuse a non-Mac before reading the project, so the message names the real limit.
  if (context.platform !== "darwin") throw new SimulatorUnsupportedError(context.platform);
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  return captureAndImport(action, target, await iosSources(action, context), context);
}

async function captureAndroid(
  action: AndroidCaptureAction,
  context: CaptureContext,
  defaultStoreSpecsPath: string,
): Promise<CaptureCommandResult> {
  const target = await prepareTarget(action, defaultStoreSpecsPath);
  return captureAndImport(action, target, await androidSources(action, context), context);
}

export async function runCaptureCommand(
  args: readonly string[],
  flags: Record<string, string>,
  defaultStoreSpecsPath: string,
  context: CaptureContext,
): Promise<CaptureCommandResult> {
  const action = resolveCaptureAction(args, flags);
  switch (action.kind) {
    case "devices": {
      const listing = await listDevices(context);
      return { output: action.json ? JSON.stringify(listing, null, 2) : formatListing(listing), warnings: [] };
    }
    case "ios":
      return captureIos(action, context, defaultStoreSpecsPath);
    case "android":
      return captureAndroid(action, context, defaultStoreSpecsPath);
  }
}
