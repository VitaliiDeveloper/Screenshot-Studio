// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  buildBundleEntries,
  DEFAULT_STORE_SPECS,
  findStoreTarget,
  type BundleEntry,
} from "@screenshot-studio/core/export";
import { Project, type Screen } from "@screenshot-studio/core/model";
import {
  appStoreUploadPlan,
  googlePlayUploadPlan,
  microsoftStoreArchiveName,
  microsoftStoreLanguageTag,
  microsoftStoreListing,
  microsoftStoreUploadPlan,
} from "./store-upload-plan.js";

function entry(device: string, sizeId: string, locale: string, id: string, platform = "android", storeTargetId?: string): BundleEntry {
  return {
    screen: { id, name: id, platform, device, locale, ...(storeTargetId ? { storeTargetId } : {}) } as Screen,
    target: findStoreTarget(DEFAULT_STORE_SPECS, platform, device, sizeId),
    relativePath: "unused.png",
  };
}

describe("googlePlayUploadPlan", () => {
  it("plans examples/connected-launch: one phone slot in en-US, every other family skipped", async () => {
    const raw = await readFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), "utf8");
    const project = Project.parse(JSON.parse(raw));
    const plan = googlePlayUploadPlan(buildBundleEntries(project, project.preferredExportLayoutId, DEFAULT_STORE_SPECS, {}));

    expect(plan.locales).toEqual([{
      locale: "en-US",
      projectLocale: "en",
      slots: [{
        imageType: "phoneScreenshots",
        upload: [expect.objectContaining({ relativePath: "en-US/phoneScreenshots/01.png" })],
        replace: null,
      }],
      untouchedSlots: ["sevenInchScreenshots", "tenInchScreenshots", "tvScreenshots", "wearScreenshots", "featureGraphic"],
    }]);
    expect(plan.untouchedLocales).toBeNull();
    expect(plan.entries.map(({ relativePath }) => relativePath)).toEqual(["en-US/phoneScreenshots/01.png"]);
    expect(plan.skipped.map(({ screen }) => `${screen.platform}/${screen.device}`))
      .toEqual(["apple/iphone", "apple/iphone", "apple/iphone", "web/desktop"]);
  });

  it("keeps project order per slot and fills replacements and untouched locales from the store", () => {
    const plan = googlePlayUploadPlan([
      entry("phone", "phone-portrait", "uk", "b"),
      entry("tablet-10", "tablet-10-landscape", "uk", "t"),
      entry("phone", "phone-portrait", "uk", "a"),
      entry("chromebook", "chromebook-landscape", "uk", "c"),
    ], {
      locales: ["uk", "de-DE"],
      images: new Map([["uk/phoneScreenshots", [{ id: "old-1" }, { id: "old-2" }]]]),
    });

    expect(plan.locales[0]!.slots).toEqual([
      expect.objectContaining({ imageType: "phoneScreenshots", replace: [{ id: "old-1" }, { id: "old-2" }] }),
      expect.objectContaining({ imageType: "tenInchScreenshots", replace: [] }),
    ]);
    expect(plan.locales[0]!.slots[0]!.upload.map(({ screenId }) => screenId)).toEqual(["b", "a"]);
    expect(plan.untouchedLocales).toEqual(["de-DE"]);
    expect(plan.skipped.map(({ screen }) => screen.id)).toEqual(["c"]);
  });

  it("rejects every over-full slot at once, before anything reaches the store", () => {
    const phones = Array.from({ length: 9 }, (_, index) => entry("phone", "phone-portrait", "en", `p${index}`));
    const tablets = Array.from({ length: 9 }, (_, index) => entry("tablet-7", "tablet-7-portrait", "de", `t${index}`));
    expect(() => googlePlayUploadPlan([...phones, ...tablets])).toThrow(
      /en-US phoneScreenshots has 9 images; Google Play accepts at most 8\nde-DE sevenInchScreenshots has 9 images/,
    );
    expect(() => googlePlayUploadPlan(phones.slice(0, 8))).not.toThrow();
  });

  it("rejects unmapped and colliding locales", () => {
    expect(() => googlePlayUploadPlan([entry("phone", "phone-portrait", "pt", "a")]))
      .toThrow(/Locale "pt" matches several Google Play locales/);
    expect(() => googlePlayUploadPlan([
      entry("phone", "phone-portrait", "he", "a"),
      entry("phone", "phone-portrait", "iw-IL", "b"),
    ])).toThrow(/Locales "he" and "iw-IL" both map to Google Play locale "iw-IL"/);
  });
});

describe("appStoreUploadPlan", () => {
  it("plans examples/connected-launch: one iPhone set in en-US, every other target skipped with a reason", async () => {
    const raw = await readFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), "utf8");
    const project = Project.parse(JSON.parse(raw));
    const plan = appStoreUploadPlan(buildBundleEntries(project, project.preferredExportLayoutId, DEFAULT_STORE_SPECS, {}), DEFAULT_STORE_SPECS);

    expect(plan.platforms).toEqual(["IOS"]);
    expect(plan.locales).toEqual([{
      platform: "IOS",
      locale: "en-US",
      projectLocale: "en",
      sets: [{
        displayType: "APP_IPHONE_61",
        upload: ["hero", "save-fast", "stay-organized"].map((screenId, index) => expect.objectContaining({
          screenId,
          sizeId: "6.3",
          relativePath: `en-US/APP_IPHONE_61/0${index + 1}.png`,
        })),
        replace: null,
      }],
    }]);
    expect(plan.entries.map(({ relativePath }) => relativePath))
      .toEqual(["en-US/APP_IPHONE_61/01.png", "en-US/APP_IPHONE_61/02.png", "en-US/APP_IPHONE_61/03.png"]);
    expect(plan.skipped.map(({ entry: { screen }, reason }) => [`${screen.platform}/${screen.device}`, reason]))
      .toEqual([["android/phone", "Not an App Store target"], ["web/desktop", "Not an App Store target"]]);
  });

  it("groups by platform, locale and display type in export order, folding landscape twins into one set", () => {
    const plan = appStoreUploadPlan([
      entry("iphone", "6.9", "de", "a", "apple"),
      entry("macos", "2880x1800", "de", "m", "apple"),
      entry("iphone", "6.9-landscape", "de", "b", "apple"),
      entry("iphone", "duo-inner", "de", "d", "apple"),
      entry("watchos", "ultra-3", "de", "w", "apple"),
      entry("tvos", "4k", "de", "t", "apple"),
    ], DEFAULT_STORE_SPECS, { images: new Map([["IOS/de-DE/APP_IPHONE_67", [{ id: "old-1" }]]]) });

    expect(plan.platforms).toEqual(["IOS", "MAC_OS", "TV_OS"]);
    expect(plan.locales.map(({ platform, locale, sets }) => [platform, locale, sets.map(({ displayType, upload, replace }) =>
      [displayType, upload.map(({ screenId }) => screenId), replace])])).toEqual([
      ["IOS", "de-DE", [["APP_IPHONE_67", ["a", "b"], [{ id: "old-1" }]], ["APP_WATCH_ULTRA", ["w"], []]]],
      ["MAC_OS", "de-DE", [["APP_DESKTOP", ["m"], []]]],
      ["TV_OS", "de-DE", [["APP_APPLE_TV", ["t"], []]]],
    ]);
    expect(plan.skipped).toEqual([{
      entry: expect.objectContaining({ screen: expect.objectContaining({ id: "d" }) }),
      reason: "The App Store Connect API has no display type for iPhone Duo screenshots",
    }]);
  });

  it("rejects every over-full set at once, before anything reaches the store", () => {
    const phones = Array.from({ length: 11 }, (_, index) => entry("iphone", "6.5", "en", `p${index}`, "apple"));
    const pads = Array.from({ length: 11 }, (_, index) => entry("ipad", "11", "ja", `i${index}`, "apple"));
    expect(() => appStoreUploadPlan([...phones, ...pads], DEFAULT_STORE_SPECS)).toThrow(
      /en-US APP_IPHONE_65 has 11 screenshots; App Store Connect accepts at most 10\nja APP_IPAD_PRO_3GEN_11 has 11 screenshots/,
    );
    expect(() => appStoreUploadPlan(phones.slice(0, 10), DEFAULT_STORE_SPECS)).not.toThrow();
  });

  it("keeps the lead size of a set two sizes share and skips the other with both sizes named", async () => {
    const raw = await readFile(new URL("../../../examples/connected-launch/app-store-screenshots.json", import.meta.url), "utf8");
    const project = JSON.parse(raw);
    const hero = project.layouts[0].screens.find((screen: { id: string }) => screen.id === "hero");
    project.layouts[0].screens.push(
      { ...structuredClone(hero), id: "pad", device: "ipad", artboard: { width: 1032, height: 1376 } },
      { ...structuredClone(hero), id: "pad-129", device: "ipad", storeTargetId: "12.9", artboard: { width: 1024, height: 1366 } },
    );
    const parsed = Project.parse(project);
    const plan = appStoreUploadPlan(buildBundleEntries(parsed, parsed.preferredExportLayoutId, DEFAULT_STORE_SPECS, { platform: "apple" }), DEFAULT_STORE_SPECS);

    expect(plan.locales[0]!.sets.map(({ displayType, upload }) => [displayType, upload.map(({ screenId, sizeId }) => `${screenId}@${sizeId}`)]))
      .toEqual([
        ["APP_IPHONE_61", ["hero@6.3", "save-fast@6.3", "stay-organized@6.3"]],
        ["APP_IPAD_PRO_3GEN_129", ["pad@13"]],
      ]);
    expect(plan.skipped.map(({ entry: { screen }, reason }) => [screen.id, reason])).toEqual([[
      "pad-129",
      "12.9 (2048x2732) and 13 (2064x2752) both fill APP_IPAD_PRO_3GEN_129, which takes one size; 13 is uploaded",
    ]]);
    expect(plan.entries.map(({ screen }) => screen.id)).not.toContain("pad-129");
  });

  it("falls back to a root screen's size when the lead is absent, and stops when nothing decides", () => {
    const specs = structuredClone(DEFAULT_STORE_SPECS);
    specs.platforms.apple.families.ipad.leadStoreSizeId = "11";
    const variant = (sizeId: string, id: string) => {
      const base = entry("ipad", sizeId, "en", id, "apple");
      return { ...base, screen: { ...base.screen, storeTargetId: sizeId } as Screen };
    };
    const plan = appStoreUploadPlan([variant("13", "a"), entry("ipad", "12.9", "en", "root", "apple")], specs);
    expect(plan.entries.map(({ screen }) => screen.id)).toEqual(["root"]);
    expect(plan.skipped.map(({ entry: { screen } }) => screen.id)).toEqual(["a"]);

    expect(() => appStoreUploadPlan([variant("13", "a"), variant("12.9", "b")], specs)).toThrow(
      /^en-US APP_IPAD_PRO_3GEN_129 mixes 2064x2752 and 2048x2732 screenshots and none is the lead size; keep one size per display type$/,
    );
  });

  it("skips an App Store target that a custom catalog leaves unmapped", () => {
    const unmapped = entry("iphone", "6.9", "en", "a", "apple");
    const { appStoreConnect: _omitted, ...target } = unmapped.target;
    const plan = appStoreUploadPlan([{ ...unmapped, target }], DEFAULT_STORE_SPECS);
    expect(plan.entries).toEqual([]);
    expect(plan.skipped[0]!.reason).toBe("The store catalog gives this target no App Store Connect display type");
  });

  it("rejects ambiguous locales and locales App Store Connect has no code for", () => {
    expect(() => appStoreUploadPlan([entry("iphone", "6.9", "pt", "a", "apple")], DEFAULT_STORE_SPECS))
      .toThrow(/Locale "pt" matches several App Store Connect locales/);
    expect(() => appStoreUploadPlan([entry("iphone", "6.9", "eo", "a", "apple")], DEFAULT_STORE_SPECS))
      .toThrow(/^Locale "eo" has no App Store Connect locale code$/);
  });
});

describe("microsoftStoreUploadPlan", () => {
  const windows = (device: string, sizeId: string, locale: string, id: string, variant = false) =>
    entry(device, sizeId, locale, id, "windows", variant ? sizeId : undefined);

  it("plans offline by normalized locale, one slot per device family, skipping other platforms", () => {
    const plan = microsoftStoreUploadPlan([
      windows("desktop", "4k", "en_US", "a"),
      windows("xbox", "full-hd", "en_US", "x"),
      entry("phone", "phone-portrait", "en", "p"),
      windows("desktop", "4k", "en_US", "b"),
    ], DEFAULT_STORE_SPECS);

    expect(plan.locales).toEqual([{
      listing: null,
      projectLocale: "en_US",
      slots: [
        { imageType: "Screenshot", replace: null, upload: [expect.objectContaining({ screenId: "a", relativePath: "en-us/Screenshot/01.png" }), expect.objectContaining({ screenId: "b", relativePath: "en-us/Screenshot/02.png" })] },
        { imageType: "XboxScreenshot", replace: null, upload: [expect.objectContaining({ screenId: "x", relativePath: "en-us/XboxScreenshot/01.png" })] },
      ],
    }]);
    expect(plan.untouchedListings).toBeNull();
    expect(plan.skipped).toEqual([{ entry: expect.objectContaining({ relativePath: "unused.png" }), reason: "Not a Microsoft Store target" }]);
    expect(microsoftStoreArchiveName(plan.locales[0]!.slots[0]!.upload[1]!)).toBe("en-us-Screenshot-02.png");
  });

  it("matches the store listings and fills replacements and untouched listings from the submission", () => {
    const plan = microsoftStoreUploadPlan([windows("holographic", "minimum", "de", "h"), windows("desktop", "4k", "en", "d")], DEFAULT_STORE_SPECS, {
      listings: ["en-us", "en-gb", "de-de", "fr-fr"],
      images: new Map([["en-us/Screenshot", [{ id: "1" }, { id: "2" }]]]),
    });
    expect(plan.locales.map(({ listing, projectLocale, slots }) => [listing, projectLocale, slots.map(({ imageType, replace }) => [imageType, replace])]))
      .toEqual([["de-de", "de", [["HoloLensScreenshot", []]]], ["en-us", "en", [["Screenshot", [{ id: "1" }, { id: "2" }]]]]]);
    expect(plan.untouchedListings).toEqual(["en-gb", "fr-fr"]);
  });

  it("keeps the lead size when one family exports several sizes", () => {
    const plan = microsoftStoreUploadPlan([
      windows("desktop", "4k", "en", "root"),
      windows("desktop", "full-hd", "en", "root-hd", true),
      windows("xbox", "4k", "en", "xbox-4k", true),
      windows("xbox", "full-hd", "en", "xbox-root"),
    ], DEFAULT_STORE_SPECS);
    expect(plan.entries.map(({ screen }) => screen.id)).toEqual(["root", "xbox-root"]);
    expect(plan.skipped.map(({ entry: { screen }, reason }) => [screen.id, reason])).toEqual([
      ["root-hd", "full-hd repeats a screen 4k already fills in Screenshot; 4k is uploaded"],
      ["xbox-4k", "4k repeats a screen full-hd already fills in XboxScreenshot; full-hd is uploaded"],
    ]);
  });

  it("enforces 10 desktop and 8 other screenshots per listing", () => {
    const desktop = Array.from({ length: 11 }, (_, index) => windows("desktop", "4k", "en", `d${index}`));
    expect(() => microsoftStoreUploadPlan(desktop, DEFAULT_STORE_SPECS)).toThrow("en Screenshot has 11 screenshots; the Microsoft Store accepts at most 10");
    expect(() => microsoftStoreUploadPlan(desktop.slice(1), DEFAULT_STORE_SPECS)).not.toThrow();
    const xbox = Array.from({ length: 9 }, (_, index) => windows("xbox", "full-hd", "en", `x${index}`));
    expect(() => microsoftStoreUploadPlan(xbox, DEFAULT_STORE_SPECS)).toThrow("en XboxScreenshot has 9 screenshots; the Microsoft Store accepts at most 8");
  });

  it("lists every unmapped, ambiguous or colliding locale before anything is rendered", () => {
    const listings = ["en-us", "en-gb", "pt-br", "pt-pt", "de-de"];
    expect(() => microsoftStoreUploadPlan([windows("desktop", "4k", "ja", "j"), windows("desktop", "4k", "pt", "p")], DEFAULT_STORE_SPECS, { listings, images: new Map() }))
      .toThrow(/no listing for locale "ja".*\n.*"pt" matches several Microsoft Store listings \(pt-br, pt-pt\)/);
    expect(() => microsoftStoreUploadPlan([windows("desktop", "4k", "en", "a"), windows("desktop", "4k", "en-US", "b")], DEFAULT_STORE_SPECS, { listings, images: new Map() }))
      .toThrow('Locales "en" and "en-US" both map to Microsoft Store listing "en-us"');
    expect(() => microsoftStoreUploadPlan([windows("desktop", "4k", "en_US", "a"), windows("desktop", "4k", "en-US", "b")], DEFAULT_STORE_SPECS))
      .toThrow('Locales "en_US" and "en-US" both map to Microsoft Store listing "en-us"');
  });

  it("maps locales to listings and never lets an unsafe tag reach a path", () => {
    expect(microsoftStoreListing("de", ["de-de", "en-us"])).toBe("de-de");
    expect(microsoftStoreListing("EN-us", ["en-US"])).toBe("en-US");
    expect(microsoftStoreListing("en", ["en-gb", "en-us"])).toBe("en-us");
    expect(microsoftStoreListing("de", ["de", "de-de"])).toBe("de");
    expect(() => microsoftStoreListing("de-AT", ["de-de"])).toThrow(/no listing for locale "de-AT"/);
    expect(() => microsoftStoreListing("en", ["en/../x", "en-us"])).not.toThrow();
    expect(microsoftStoreListing("en", ["en-us/../../x", "en-us"])).toBe("en-us");
    expect(() => microsoftStoreLanguageTag("../en")).toThrow('Locale "../en" is not a language tag the Microsoft Store can list');
  });
});
