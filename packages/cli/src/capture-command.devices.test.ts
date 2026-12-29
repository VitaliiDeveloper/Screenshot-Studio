// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import { runCaptureCommand } from "./capture-command.js";
import { STORE_SPECS_PATH, context, ok } from "./capture-command-test-support.js";
import { CaptureToolMissingError, type RunProcess } from "./device-capture.js";

const PHONE_FOR_LIST = {
  udid: "PHONE-1",
  name: "iPhone 16 Pro",
  state: "Booted",
  deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro",
};

describe("capture devices", () => {
  it("lists Android devices and explains why the Simulator is unavailable", async () => {
    const run = vi.fn<RunProcess>(async (_command, args) => {
      if (args[0] === "devices") return ok("List of devices attached\nemulator-5554 device model:Pixel_9\ntab device\nR58 unauthorized\n");
      return ok(args[1] === "tab" ? "tablet\n" : "emulator\n");
    });
    const { output } = await runCaptureCommand(["devices"], {}, STORE_SPECS_PATH, context(run, "win32"));
    const lines = output.split("\n");
    expect(lines[0]).toBe("iOS Simulator (booted):");
    expect(lines[1]).toMatch(/^ {2}unavailable: iOS Simulator capture needs macOS/u);
    expect(lines.slice(2)).toEqual([
      "Android (adb):",
      "  emulator-5554  Pixel 9  --device phone",
      "  tab  --device tablet-7 or tablet-10",
      "  R58  unauthorized",
    ]);
    // The unauthorized device is listed but never queried.
    expect(run.mock.calls.some(([, args]) => args[1] === "R58")).toBe(false);
  });

  it("keeps listing the other devices when one stops answering", async () => {
    const run = vi.fn<RunProcess>(async (_command, args) => {
      if (args[0] === "devices") return ok("List of devices attached\ngone device\nemulator-5554 device\n");
      if (args[1] === "gone") return { code: 1, signal: null, stdout: Buffer.alloc(0), stderr: "error: device 'gone' not found" };
      return ok("emulator\n");
    });
    const { output } = await runCaptureCommand(["devices"], {}, STORE_SPECS_PATH, context(run, "linux"));
    expect(output.split("\n").slice(2)).toEqual(["Android (adb):", "  gone  device", "  emulator-5554  --device phone"]);
  });

  it("prints JSON and reports a missing adb without failing", async () => {
    const run = vi.fn<RunProcess>(async (command, args) => {
      if (command === "adb") throw new CaptureToolMissingError("adb");
      if (args[1] === "list") {
        return ok(JSON.stringify({ devices: { "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [PHONE_FOR_LIST] } }));
      }
      throw new Error("unexpected");
    });
    const { output } = await runCaptureCommand(["devices"], { json: "true" }, STORE_SPECS_PATH, context(run, "darwin"));
    expect(JSON.parse(output)).toEqual({
      ios: { available: true, simulators: [{ udid: "PHONE-1", name: "iPhone 16 Pro", runtime: "iOS 18.2", device: "iphone" }] },
      android: { available: false, reason: expect.stringMatching(/adb was not found/u), devices: [] },
    });
  });
});
