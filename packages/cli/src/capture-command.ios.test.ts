// SPDX-License-Identifier: Apache-2.0
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCaptureCommand } from "./capture-command.js";
import {
  STORE_SPECS_PATH,
  context,
  png,
  projectFolder,
  readProject,
  simulatorRun,
} from "./capture-command-test-support.js";
import type { RunProcess } from "./device-capture.js";
import { DURABLE_SCENARIO_TIMEOUT_MS } from "./durable-scenario-test-support.js";
import { removeTempRoots } from "@screenshot-studio/core/test-support";

afterEach(removeTempRoots);

describe("capture ios", { timeout: DURABLE_SCENARIO_TIMEOUT_MS }, () => {
  const PHONE = { udid: "PHONE-1", name: "iPhone 16 Pro", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro" };
  const PAD = { udid: "PAD-1", name: "iPad Air 11-inch (M2)", state: "Booted", deviceTypeIdentifier: "com.apple.CoreSimulator.SimDeviceType.iPad-Air-11-inch-M2" };

  it("refuses on Windows and Linux before reading the project or running a tool", async () => {
    const run = vi.fn<RunProcess>();
    for (const platform of ["win32", "linux"] as const) {
      await expect(runCaptureCommand(["ios"], { project: "missing.json", locale: "en", name: "home" }, STORE_SPECS_PATH, context(run, platform)))
        .rejects.toThrow(/iOS Simulator capture needs macOS/u);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("captures the selected simulator and infers its output family", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const run = simulatorRun(screen, [PHONE, PAD]);
    const result = await runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "pad-1" }, STORE_SPECS_PATH, context(run, "darwin"));
    expect(result.output.split("\n")[0]).toBe("Captured iPad Air 11-inch (M2) (PAD-1) as apple/ipad/en/home.png (9×16)");
    expect(run.mock.calls.at(-1)![1].slice(0, 3)).toEqual(["simctl", "io", "PAD-1"]);
    expect((await readProject(projectPath)).layouts[0]!.screens.at(-1)).toMatchObject({
      id: "apple-ipad-en-home",
      platform: "apple",
      device: "ipad",
    });
  });

  it("asks for --udid when several simulators are booted and explains when none is", async () => {
    const { projectPath } = await projectFolder();
    const flags = { project: projectPath, locale: "en", name: "home" };
    const screen = await png("#445566");
    await expect(runCaptureCommand(["ios"], flags, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE, PAD]), "darwin")))
      .rejects.toThrow("More than one simulator is booted; pass --udid <udid>. Booted: PAD-1 (iPad Air 11-inch (M2)), PHONE-1 (iPhone 16 Pro).");
    await expect(runCaptureCommand(["ios"], flags, STORE_SPECS_PATH, context(simulatorRun(screen, []), "darwin")))
      .rejects.toThrow(/No iOS Simulator is booted/u);
    await expect(runCaptureCommand(["ios"], { ...flags, udid: "GONE" }, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE]), "darwin")))
      .rejects.toThrow(/No booted simulator has UDID GONE\. .*Booted: PHONE-1 \(iPhone 16 Pro\)\./u);
  });

  it("captures several simulators together, each into its own family", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const run = simulatorRun(screen, [PHONE, PAD]);
    const result = await runCaptureCommand(
      ["ios"],
      { project: projectPath, locale: "en", name: "home", udid: "phone-1,PAD-1" },
      STORE_SPECS_PATH,
      context(run, "darwin"),
    );
    expect(result.output.split("\n")).toEqual([
      "Captured iPhone 16 Pro (PHONE-1) as apple/iphone/en/home.png (9×16)",
      "Captured iPad Air 11-inch (M2) (PAD-1) as apple/ipad/en/home.png (9×16)",
      "Imported 2 screenshots",
    ]);
    expect(run.mock.calls.filter(([, args]) => args[1] === "io").map(([, args]) => args[2])).toEqual(["PHONE-1", "PAD-1"]);
    expect((await readProject(projectPath)).layouts[0]!.screens.slice(1).map(({ id }) => id))
      .toEqual(["apple-ipad-en-home", "apple-iphone-en-home"]);
  });

  it("refuses two simulators of one family and names an unclassified one in a list", async () => {
    const { projectPath } = await projectFolder();
    const screen = await png("#445566");
    const otherPhone = { ...PHONE, udid: "PHONE-2", name: "iPhone 16" };
    const run = simulatorRun(screen, [PHONE, otherPhone]);
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "PHONE-1,PHONE-2" }, STORE_SPECS_PATH, context(run, "darwin")))
      .rejects.toThrow(/iPhone 16 Pro \(PHONE-1\) and iPhone 16 \(PHONE-2\) both capture as apple\/iphone/u);
    expect(run.mock.calls.some(([, args]) => args[1] === "io")).toBe(false);

    const custom = { udid: "X-1", name: "Custom Device", state: "Booted", deviceTypeIdentifier: "custom" };
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home", udid: "PHONE-1,X-1" }, STORE_SPECS_PATH, context(simulatorRun(screen, [PHONE, custom]), "darwin")))
      .rejects.toThrow(/Cannot tell which output family Custom Device is; pass --device <.*> \(one per --udid entry, in order\)$/u);
  });

  it("needs --device for a simulator model it cannot classify", async () => {
    const { projectPath } = await projectFolder();
    const custom = { udid: "X-1", name: "Custom Device", state: "Booted", deviceTypeIdentifier: "custom" };
    await expect(runCaptureCommand(["ios"], { project: projectPath, locale: "en", name: "home" }, STORE_SPECS_PATH, context(simulatorRun(await png("#000000"), [custom]), "darwin")))
      .rejects.toThrow(/Cannot tell which output family Custom Device is; pass --device/u);
  });
});
