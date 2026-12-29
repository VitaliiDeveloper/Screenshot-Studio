// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { packagedDataRoot } from "./data-root.js";

describe("packagedDataRoot", () => {
  it("uses the per-user data folder of each platform", () => {
    expect(packagedDataRoot({}, "darwin", "/Users/ada"))
      .toBe("/Users/ada/Library/Application Support/screenshot-studio");
    expect(packagedDataRoot({}, "linux", "/home/ada")).toBe("/home/ada/.local/share/screenshot-studio");
    expect(packagedDataRoot({ XDG_DATA_HOME: "/data" }, "linux", "/home/ada")).toBe("/data/screenshot-studio");
    expect(packagedDataRoot({ LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" }, "win32", "C:\\Users\\ada"))
      .toBe("C:\\Users\\ada\\AppData\\Local\\screenshot-studio");
  });

  it("resolves an explicit SCREENSHOT_STUDIO_DATA_ROOT against the launch directory", () => {
    expect(packagedDataRoot({ SCREENSHOT_STUDIO_DATA_ROOT: "studio-data" }, "darwin", "/Users/ada"))
      .toBe(join(process.cwd(), "studio-data"));
  });
});
