// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { AndroidCaptureAction, IosCaptureAction } from "./capture-arguments.js";
import {
  AdbClient,
  DeviceCaptureError,
  SIMULATOR_DEVICES,
  androidStateProblem,
  captureSimulatorScreen,
  inferAndroidDevice,
  listBootedSimulators,
  type AndroidDevice,
  type AndroidOutputDevice,
  type BootedSimulator,
  type CaptureContext,
  type SimulatorDevice,
} from "./device-capture.js";

export type Placement = { platform: "apple"; device: SimulatorDevice } | { platform: "android"; device: AndroidOutputDevice };

/** One selected device, resolved to its output family before any screen is captured. */
export interface CaptureSource {
  label: string;
  placement: Placement;
  capture(): Promise<Uint8Array>;
}

function selectSimulator(simulators: readonly BootedSimulator[], udid: string | undefined): BootedSimulator {
  const booted = simulators.map(({ udid: id, name }) => `${id} (${name})`).join(", ");
  if (udid !== undefined) {
    const match = simulators.find((simulator) => simulator.udid.toLowerCase() === udid.toLowerCase());
    if (match) return match;
    throw new DeviceCaptureError(
      `No booted simulator has UDID ${udid}. Boot it with \`xcrun simctl boot ${udid}\`.`
        + (booted ? ` Booted: ${booted}.` : ""),
    );
  }
  if (simulators.length === 1) return simulators[0]!;
  if (simulators.length === 0) {
    throw new DeviceCaptureError(
      "No iOS Simulator is booted. Start one from Xcode or with `open -a Simulator`, then try again.",
    );
  }
  throw new DeviceCaptureError(`More than one simulator is booted; pass --udid <udid>. Booted: ${booted}.`);
}

function selectAndroidDevice(devices: readonly AndroidDevice[], serial: string | undefined): AndroidDevice {
  if (serial !== undefined) {
    const match = devices.find((device) => device.serial === serial);
    if (!match) {
      const listed = devices.map((device) => device.serial).join(", ");
      throw new DeviceCaptureError(`adb lists no device ${serial}.${listed ? ` Connected: ${listed}.` : ""}`);
    }
    const problem = androidStateProblem(match);
    if (problem) throw new DeviceCaptureError(problem);
    return match;
  }
  const ready = devices.filter((device) => !androidStateProblem(device));
  if (ready.length === 1) return ready[0]!;
  if (ready.length > 1) {
    throw new DeviceCaptureError(
      `More than one Android device is connected; pass --serial <serial>. Ready: ${ready.map((device) => device.serial).join(", ")}.`,
    );
  }
  const blocked = devices.map(androidStateProblem).filter((problem): problem is string => problem !== undefined);
  if (blocked.length > 0) throw new DeviceCaptureError(blocked.join("\n"));
  throw new DeviceCaptureError(
    "No Android device or emulator is connected. Start an emulator or connect a device with USB "
      + "debugging enabled, then check `screenshots capture devices`.",
  );
}

export async function iosSources(action: IosCaptureAction, context: CaptureContext): Promise<CaptureSource[]> {
  const booted = await listBootedSimulators(context);
  const selected = action.udids
    ? action.udids.map((udid) => selectSimulator(booted, udid))
    : [selectSimulator(booted, undefined)];
  return selected.map((simulator, index) => {
    const device = action.devices?.[index] ?? simulator.device;
    if (!device) {
      throw new DeviceCaptureError(
        `Cannot tell which output family ${simulator.name} is; pass --device <${SIMULATOR_DEVICES.join("|")}>`
          + (selected.length > 1 ? " (one per --udid entry, in order)" : ""),
      );
    }
    return {
      label: `${simulator.name} (${simulator.udid})`,
      placement: { platform: "apple", device },
      capture: () => captureSimulatorScreen(context, simulator.udid),
    };
  });
}

export async function androidSources(action: AndroidCaptureAction, context: CaptureContext): Promise<CaptureSource[]> {
  const adb = new AdbClient(context);
  const listed = await adb.listDevices();
  const selected = action.serials
    ? action.serials.map((serial) => selectAndroidDevice(listed, serial))
    : [selectAndroidDevice(listed, undefined)];
  const sources: CaptureSource[] = [];
  for (const [index, entry] of selected.entries()) {
    let device = action.devices?.[index];
    if (!device) {
      const inference = inferAndroidDevice(await adb.characteristics(entry.serial));
      if (inference.kind === "ambiguous") {
        throw new DeviceCaptureError(
          `${entry.serial} is a tablet; pass --device ${inference.candidates.join(" or ")} for its store screenshot class`
            + (selected.length > 1 ? " (one per --serial entry, in order)" : ""),
        );
      }
      device = inference.device;
    }
    sources.push({
      label: entry.model ? `${entry.model} (${entry.serial})` : entry.serial,
      placement: { platform: "android", device },
      capture: () => adb.captureScreen(entry.serial),
    });
  }
  return sources;
}
