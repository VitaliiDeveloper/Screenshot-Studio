// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { afterEach, expect, it, vi } from "vitest";
import { dispatchCommand } from "./command-dispatch.js";
import { runExportCommand } from "./export-command.js";

vi.mock("./export-command.js", () => ({ runExportCommand: vi.fn() }));

const previousExitCode = process.exitCode;

afterEach(() => {
  process.exitCode = previousExitCode;
});

it.each([
  [0, undefined],
  [1, 1],
] as const)("maps an export result of %i to the process exit code", async (exitCode, expected) => {
  process.exitCode = undefined;
  vi.mocked(runExportCommand).mockResolvedValueOnce({ exitCode });

  await dispatchCommand("export", ["--browser", "chrome"], { storeSpecsPath: "/store-specs.json" });

  expect(process.exitCode).toBe(expected);
  expect(vi.mocked(runExportCommand).mock.lastCall?.[3]).toEqual({ skipFailedScreens: true });
});
