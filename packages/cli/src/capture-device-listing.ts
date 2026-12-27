// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import {
  AdbClient,
  DeviceCaptureError,
  androidStateProblem,
  inferAndroidDevice,
  listBootedSimulators,
  type AndroidDevice,
  type AndroidOutputDevice,
  type BootedSimulator,
  type CaptureContext,
} from "./device-capture.js";

/** What `screenshots capture devices` reports; `--json` prints it as is. */
export interface DeviceListing {
  ios: { available: boolean; reason?: string; simulators: BootedSimulator[] };
  android: {
    available: boolean;
    reason?: string;
    devices: Array<AndroidDevice & { device?: AndroidOutputDevice; deviceCandidates?: readonly AndroidOutputDevice[] }>;
  };
}

export async function listDevices(context: CaptureContext): Promise<DeviceListing> {
  const listing: DeviceListing = {
    ios: { available: false, simulators: [] },
    android: { available: false, devices: [] },
  };
  try {
    listing.ios = { available: true, simulators: await listBootedSimulators(context) };
  } catch (error) {
    if (!(error instanceof DeviceCaptureError)) throw error;
    listing.ios.reason = error.message;
  }
  const adb = new AdbClient(context);
  try {
    const devices = await adb.listDevices();
    listing.android = { available: true, devices: [] };
    for (const device of devices) {
      if (androidStateProblem(device)) {
        listing.android.devices.push(device);
        continue;
      }
      let characteristics: string;
      try {
        characteristics = await adb.characteristics(device.serial);
      } catch (error) {
        // One device that stops answering must not hide the others; it lists without a hint.
        if (!(error instanceof DeviceCaptureError)) throw error;
        listing.android.devices.push(device);
        continue;
      }
      const inference = inferAndroidDevice(characteristics);
      listing.android.devices.push(inference.kind === "inferred"
        ? { ...device, device: inference.device }
        : { ...device, deviceCandidates: inference.candidates });
    }
  } catch (error) {
    if (!(error instanceof DeviceCaptureError)) throw error;
    listing.android.reason = error.message;
  }
  return listing;
}

export function formatListing(listing: DeviceListing): string {
  const lines = ["iOS Simulator (booted):"];
  if (!listing.ios.available) lines.push(`  unavailable: ${listing.ios.reason}`);
  else if (listing.ios.simulators.length === 0) lines.push("  none booted");
  for (const simulator of listing.ios.simulators) {
    const device = simulator.device ? `--device ${simulator.device}` : "--device required";
    lines.push(`  ${simulator.udid}  ${simulator.name} (${simulator.runtime})  ${device}`);
  }
  lines.push("Android (adb):");
  if (!listing.android.available) lines.push(`  unavailable: ${listing.android.reason}`);
  else if (listing.android.devices.length === 0) lines.push("  none connected");
  for (const device of listing.android.devices) {
    const label = device.model ?? device.product ?? "";
    const hint = device.device
      ? `--device ${device.device}`
      : device.deviceCandidates
        ? `--device ${device.deviceCandidates.join(" or ")}`
        : device.state;
    lines.push(`  ${device.serial}  ${label ? `${label}  ` : ""}${hint}`);
  }
  return lines.join("\n");
}
