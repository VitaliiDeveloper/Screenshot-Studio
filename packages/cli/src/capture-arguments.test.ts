// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveCaptureAction } from "./capture-arguments.js";

describe("resolveCaptureAction", () => {
  it("prints usage without a subcommand and refuses unknown ones", () => {
    expect(() => resolveCaptureAction([], {})).toThrow(/^Usage: screenshots capture devices/u);
    expect(() => resolveCaptureAction(["windows"], {})).toThrow(/Unknown capture subcommand: windows/u);
    expect(() => resolveCaptureAction(["devices", "extra"], {})).toThrow('Unexpected argument "extra"');
  });

  it("keeps each flag to the subcommands that read it", () => {
    expect(() => resolveCaptureAction(["devices"], { locale: "en" })).toThrow(/--locale applies only to capture ios and capture android/u);
    expect(() => resolveCaptureAction(["android"], { udid: "X", locale: "en", name: "home" })).toThrow(/--udid applies only to capture ios/u);
    expect(() => resolveCaptureAction(["ios"], { serial: "X", locale: "en", name: "home" })).toThrow(/--serial applies only to capture android/u);
    expect(() => resolveCaptureAction(["ios"], { json: "true", locale: "en", name: "home" })).toThrow(/--json applies only to capture devices/u);
  });

  it("needs a locale and a name that are single portable path segments", () => {
    expect(() => resolveCaptureAction(["android"], { name: "home" })).toThrow(/capture needs --locale/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en" })).toThrow(/capture needs --name/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "../home" })).toThrow(/--name "\.\.\/home" must be/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en/US", name: "home" })).toThrow(/--locale "en\/US" must be/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: ".hidden" })).toThrow(/--name/u);
    expect(resolveCaptureAction(["android"], { locale: "pt-BR", name: "Home.PNG" })).toMatchObject({ locale: "pt-BR", names: ["Home"] });
  });

  it("checks --device against the platform and refuses option-like device ids", () => {
    expect(() => resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "macos" }))
      .toThrow(/--device macos is not an iOS Simulator output family; use one of: iphone, ipad, tvos, watchos, visionos/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", device: "iphone" }))
      .toThrow(/not an Android output family/u);
    expect(() => resolveCaptureAction(["android"], { locale: "en", name: "home", serial: "-d" })).toThrow(/not a device serial/u);
    expect(resolveCaptureAction(["ios"], { locale: "en", name: "home", device: "ipad", udid: "ABC", refresh: "true", layout: "Default" }))
      .toMatchObject({ kind: "ios", devices: ["ipad"], udids: ["ABC"], refresh: true, layout: "Default" });
  });
});

describe("resolveCaptureAction batches", () => {
  const base = { locale: "en" };

  it("reads comma-separated names, devices, and identifiers in order", () => {
    expect(resolveCaptureAction(["android"], {
      ...base, name: "home, search,Settings.png", delay: "2.5", serial: "a,b", device: "phone,tablet-10", "save-raw": "raw",
    })).toMatchObject({
      kind: "android",
      names: ["home", "search", "Settings"],
      serials: ["a", "b"],
      devices: ["phone", "tablet-10"],
      delaySeconds: 2.5,
      saveRawDir: resolve("raw"),
    });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone,ipad" }))
      .toMatchObject({ udids: ["A", "B"], devices: ["iphone", "ipad"] });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A", device: "ipad" }))
      .toMatchObject({ udids: ["A"], devices: ["ipad"] });
    expect(resolveCaptureAction(["ios"], { ...base, name: "home", delay: "0" })).toMatchObject({ delaySeconds: 0 });
  });

  it("refuses empty entries and repeated names, UDIDs, and serials", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home,,search", delay: "1" })).toThrow('--name "home,,search" has an empty entry');
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a," })).toThrow(/--serial "a," has an empty entry/u);
    expect(() => resolveCaptureAction(["android"], { ...base, name: "My.Home,my_home", delay: "1" }))
      .toThrow('--name lists "My.Home" and "my_home", which share one capture key; give each screen a distinct name');
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "abc,ABC" })).toThrow("--udid lists ABC more than once");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,a" })).toThrow("--serial lists a more than once");
    // adb serials are case-sensitive, unlike simulator UDIDs.
    expect(resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,A" })).toMatchObject({ serials: ["a", "A"] });
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,-d" })).toThrow(/"-d" is not a device serial/u);
  });

  it("needs a delay between several screens and keeps it to a sane number of seconds", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home,search" }))
      .toThrow("--name lists 2 screens; pass --delay <seconds> to get time to open each screen before it is captured");
    for (const delay of ["soon", "-1", "1e3", "601", "5s", ""]) {
      expect(() => resolveCaptureAction(["android"], { ...base, name: "home", delay }), delay)
        .toThrow(`--delay "${delay}" must be a number of seconds from 0 to 600`);
    }
    expect(resolveCaptureAction(["android"], { ...base, name: "home", delay: "600" })).toMatchObject({ delaySeconds: 600 });
  });

  it("matches a --device list to the selected devices", () => {
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b,c", device: "phone,tv" }))
      .toThrow("--device lists 2 families for 3 devices; pass one family per --serial entry, in the same order");
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", device: "iphone,ipad" }))
      .toThrow("--device lists 2 families for 1 device; pass one family, or select several devices with --udid and pass one family per entry");
  });

  it("refuses one --device family for several devices, which would import over each other", () => {
    // One family for every device used to pass parsing and then always fail once the devices were listed.
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone" }))
      .toThrow("--device lists 1 family for 2 devices; pass one family per --udid entry, in the same order");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b", device: "tablet-10" }))
      .toThrow("--device lists 1 family for 2 devices; pass one family per --serial entry, in the same order");
    expect(() => resolveCaptureAction(["android"], { ...base, name: "home", serial: "a,b,c", device: "phone,tv,phone" }))
      .toThrow(
        "--device lists phone for more than one device; one run imports one capture per family, locale, and name. "
          + "Capture them in separate runs under different --name values.",
      );
    expect(() => resolveCaptureAction(["ios"], { ...base, name: "home", udid: "A,B", device: "iphone,macos" }))
      .toThrow(/--device macos is not an iOS Simulator output family/u);
  });

  it("keeps --delay and --save-raw to the capturing subcommands", () => {
    expect(() => resolveCaptureAction(["devices"], { delay: "1" })).toThrow(/--delay applies only to capture ios and capture android/u);
    expect(() => resolveCaptureAction(["devices"], { "save-raw": "raw" })).toThrow(/--save-raw applies only to capture ios and capture android/u);
  });
});
