// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { crc32, deflateSync } from "node:zlib";
import { PNG } from "pngjs";
import { describe, expect, it, vi } from "vitest";
import { file, png, sampleProject } from "./capture-import-test-fixtures.js";
import { discoverCaptureImport, planCaptureImport } from "./index.js";

describe("discoverCaptureImport", () => {
  it("normalizes a selected project root and reports deterministic captures, assets, and counts", () => {
    const discovery = discoverCaptureImport({
      files: [
        file("Selected/screenshots/apple/iphone/en/01.png"),
        file("Selected/screenshots/android/phone/en/02.png"),
        file("Selected/assets/icons/product.png", new Uint8Array([1, 2, 3])),
      ],
    });

    expect(discovery.captures.map(({ sourcePath }) => sourcePath)).toEqual([
      "screenshots/android/phone/en/02.png",
      "screenshots/apple/iphone/en/01.png",
    ]);
    expect(discovery.assets.map(({ sourcePath, destinationPath }) => ({
      sourcePath,
      destinationPath,
    }))).toEqual([{
      sourcePath: "assets/icons/product.png",
      destinationPath: "assets/icons/product.png",
    }]);
    expect(discovery.summary).toEqual({
      screenCount: 2,
      assetCount: 1,
      platforms: [
        { id: "App Store", count: 1 },
        { id: "Google Play", count: 1 },
      ],
      devices: [
        { id: "App Store · iPhone", count: 1 },
        { id: "Google Play · Android phone", count: 1 },
      ],
      locales: [{ id: "en", count: 2 }],
    });
    // The square fixture fits no phone export size, so each capture carries a size warning.
    expect(discovery.warnings.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: "unexportable-capture-size", path: "screenshots/android/phone/en/02.png" },
      { code: "unexportable-capture-size", path: "screenshots/apple/iphone/en/01.png" },
    ]);
    expect(discovery.invalidEntries).toEqual([]);
    expect(discovery.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ["..", "unsafe-path"],
    [".", "unsafe-path"],
    ["C:", "unsafe-path"],
    ["con", "unsafe-path"],
    [".hidden", "hidden-path"],
    ["ü".repeat(60), "path-too-long"],
  ])("rejects original input paths under the invalid wrapper %s", (wrapper, code) => {
    const capturePath = `${wrapper}/screenshots/apple/iphone/en/01.png`;
    const assetPath = `${wrapper}/assets/icon.png`;
    const discovery = discoverCaptureImport({
      files: [file(capturePath), file(assetPath)],
      limits: { maxPathBytes: 128 },
    });

    expect(discovery.captures).toEqual([]);
    expect(discovery.assets).toEqual([]);
    expect(discovery.invalidEntries).toMatchObject([
      { code, path: assetPath },
      { code, path: capturePath },
    ]);
  });

  it("retains valid wrapped inputs alongside invalid original paths but blocks the plan", () => {
    const hiddenPath = "Selected/assets/.private.png";
    const unsafePath = "../screenshots/apple/iphone/en/02.png";
    const discovery = discoverCaptureImport({
      files: [
        file("Selected/screenshots/apple/iphone/en/01.png"),
        file("Selected/assets/icon.png"),
        file(hiddenPath),
        file(unsafePath),
      ],
    });

    expect(discovery.captures.map(({ sourcePath }) => sourcePath)).toEqual([
      "screenshots/apple/iphone/en/01.png",
    ]);
    expect(discovery.assets.map(({ sourcePath }) => sourcePath)).toEqual(["assets/icon.png"]);
    expect(discovery.invalidEntries).toMatchObject([
      { code: "unsafe-path", path: unsafePath },
      { code: "hidden-path", path: hiddenPath },
    ]);
    expect(planCaptureImport({
      project: sampleProject(),
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    }).canApply).toBe(false);
  });

  it("keeps the existing CLI capture-root shape and explains unsupported entries", () => {
    const discovery = discoverCaptureImport({
      files: [
        file("apple/ipad/fr/02.PNG"),
        file("android/tablet-7/en/01.png"),
        file("notes.txt", new TextEncoder().encode("notes")),
      ],
    });

    expect(discovery.captures).toHaveLength(2);
    expect(discovery.captures[0]).toMatchObject({
      sourcePath: "android/tablet-7/en/01.png",
      platform: "android",
      device: "tablet-7",
      locale: "en",
    });
    expect(discovery.captures[1]).toMatchObject({
      sourcePath: "apple/ipad/fr/02.PNG",
      platform: "apple",
      device: "ipad",
      locale: "fr",
      filename: "02.PNG",
    });
    expect(discovery.warnings).toMatchObject([
      { code: "unexportable-capture-size", path: "android/tablet-7/en/01.png" },
      { code: "unexportable-capture-size", path: "apple/ipad/fr/02.PNG" },
      {
        code: "unsupported-input",
        path: "notes.txt",
        message: "Skipping unsupported input \"notes.txt\"",
      },
    ]);
    expect(discovery.invalidEntries).toEqual([]);
  });

  it("does not warn about an Android phone capture taller than 2:1, which import frames", () => {
    const discovery = discoverCaptureImport({
      files: [file("android/phone/en/01.png", PNG.sync.write(new PNG({ width: 1080, height: 2424 })))],
    });

    expect(discovery.captures).toHaveLength(1);
    expect(discovery.warnings).toEqual([]);
  });

  it("warns, without blocking apply, when a capture aspect does not match its family lead size", () => {
    const capture = (width: number, height: number) => PNG.sync.write(new PNG({ width, height }));
    const discovery = discoverCaptureImport({
      files: [
        // 920×2000 downscaled capture: no iPhone size shares its aspect ratio.
        file("apple/iphone/en/01.png", capture(23, 50)),
        // Proportional to the 6.3" lead size (1206×2622).
        file("apple/iphone/en/02.png", capture(201, 437)),
        // Proportional to the non-lead 6.9" size (1320×2868): primary screens export at the lead.
        file("apple/iphone/en/03.png", capture(110, 239)),
      ],
    });

    expect(discovery.captures).toHaveLength(3);
    const message = (size: string) => `Capture is ${size}, which does not match the App Store · iPhone `
      + "lead size 1206×2622 aspect ratio; it imports, but export will fail";
    expect(discovery.warnings).toEqual([
      { code: "unexportable-capture-size", path: "apple/iphone/en/01.png", message: message("23×50") },
      { code: "unexportable-capture-size", path: "apple/iphone/en/03.png", message: message("110×239") },
    ]);
    const plan = planCaptureImport({
      project: sampleProject(),
      layoutId: "default",
      destinationKind: "current-project",
      discovery,
    });
    expect(plan.warnings).toEqual(discovery.warnings);
    expect(plan.canApply).toBe(true);
  });

  it("uses catalog labels for every destination and representative device summary", () => {
    const discovery = discoverCaptureImport({
      files: [
        file("apple/iphone/en/01.png"),
        file("apple/ipad/en/01.png"),
        file("apple/watchos/en/01.png"),
        file("android/phone/en/01.png"),
        file("android/tablet-7/en/01.png"),
        file("android/wear/en/01.png"),
        file("windows/xbox/en/01.png"),
        file("web/desktop/en/01.png"),
        file("web/laptop/en/01.png"),
      ],
    });

    expect(discovery.summary.platforms).toEqual([
      { id: "App Store", count: 3 },
      { id: "Google Play", count: 3 },
      { id: "Microsoft Store", count: 1 },
      { id: "Web", count: 2 },
    ]);
    expect(discovery.summary.devices).toEqual([
      { id: "App Store · iPad", count: 1 },
      { id: "App Store · iPhone", count: 1 },
      { id: "App Store · watchOS", count: 1 },
      { id: "Google Play · Android phone", count: 1 },
      { id: "Google Play · Android tablet", count: 1 },
      { id: "Google Play · Wear OS", count: 1 },
      { id: "Microsoft Store · Xbox", count: 1 },
      { id: "Web · Desktop", count: 1 },
      { id: "Web · Laptop", count: 1 },
    ]);
    expect(discovery.summary.platforms.map(({ id }) => id)).not.toContain("apple");
    expect(discovery.summary.devices.map(({ id }) => id)).not.toContain("android/tablet-7");
  });

  it("reports unsafe, duplicate portable, hidden, malformed PNG, and bounded inputs as invalid", () => {
    const discovery = discoverCaptureImport({
      files: [
        file("screenshots/apple/iphone/en/01.png", new Uint8Array([1, 2, 3])),
        file("screenshots/apple/iphone/en/01.PNG"),
        file("assets/.private/icon.png"),
        file("../outside.png"),
      ],
      limits: { maxFiles: 10, maxBytes: png.byteLength * 4, maxPathBytes: 128 },
    });

    expect(discovery.captures).toEqual([]);
    expect(discovery.assets).toEqual([]);
    expect(discovery.invalidEntries.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: "unsafe-path", path: "../outside.png" },
      { code: "hidden-path", path: "assets/.private/icon.png" },
      { code: "duplicate-path", path: "screenshots/apple/iphone/en/01.PNG" },
      { code: "duplicate-path", path: "screenshots/apple/iphone/en/01.png" },
    ]);
  });

  it("uses locale-independent portable ordering and casing", () => {
    const discovery = discoverCaptureImport({
      files: [
        file("apple/iphone/tr/z.png"),
        file("apple/iphone/tr/I.png"),
        file("apple/iphone/tr/i.PNG"),
        file("apple/iphone/tr/ä.png"),
      ],
    });

    expect(discovery.captures.map(({ sourcePath }) => sourcePath)).toEqual([
      "apple/iphone/tr/z.png",
      "apple/iphone/tr/ä.png",
    ]);
    expect(discovery.invalidEntries.map(({ code, path }) => ({ code, path }))).toEqual([
      { code: "duplicate-path", path: "apple/iphone/tr/I.png" },
      { code: "duplicate-path", path: "apple/iphone/tr/i.PNG" },
    ]);
  });

  it("rejects transient related assets", () => {
    const discovery = discoverCaptureImport({
      files: [file("assets/import.stage", new Uint8Array([1, 2, 3]))],
    });

    expect(discovery.assets).toEqual([]);
    expect(discovery.invalidEntries).toMatchObject([{
      code: "unsupported-asset",
      path: "assets/import.stage",
    }]);
  });

  it("reports malformed PNG bytes when the capture path itself is otherwise valid", () => {
    const discovery = discoverCaptureImport({
      files: [file("apple/iphone/en/01.png", new Uint8Array([1, 2, 3]))],
    });

    expect(discovery.captures).toEqual([]);
    expect(discovery.invalidEntries).toEqual([{
      code: "invalid-png",
      path: "apple/iphone/en/01.png",
      message: "Capture is not a valid PNG: apple/iphone/en/01.png",
    }]);
  });

  it("rejects a capture over the image pixel limit before decoding it", () => {
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, crc]);
    };
    const side = 9_000;
    const header = Buffer.alloc(13);
    header.writeUInt32BE(side, 0);
    header.writeUInt32BE(side, 4);
    header[8] = 1;
    // 1-bit grayscale zero rows deflate to a few KB but decode to ~324 MB of RGBA.
    const huge = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.alloc((1 + Math.ceil(side / 8)) * side))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
    const decode = vi.spyOn(PNG.sync, "read");

    const discovery = discoverCaptureImport({ files: [file("apple/iphone/en/01.png", huge)] });

    expect(discovery.invalidEntries.map(({ code }) => code)).toEqual(["invalid-png"]);
    expect(decode).not.toHaveBeenCalled();
    decode.mockRestore();
  });

  it("keeps large mixed imports deterministic at their exact limits and blocks unsafe batches", () => {
    const captures = ["en", "ar", "ja", "uk"].flatMap((locale) =>
      Array.from({ length: 10 }, (_, index) => file(`Selected/screenshots/apple/iphone/${locale}/${index + 1}.png`)));
    const assets = Array.from({ length: 200 }, (_, index) =>
      file(`Selected/assets/icon-${index}.png`, new Uint8Array([index])));
    const files = [...captures, ...assets];
    const limits = {
      maxFiles: files.length,
      maxBytes: files.reduce((total, entry) => total + entry.bytes.byteLength, 0),
    };
    const discovery = discoverCaptureImport({ files, limits });
    const reversed = discoverCaptureImport({ files: [...files].reverse(), limits });
    expect(discovery.summary).toMatchObject({ screenCount: 40, assetCount: 200 });
    expect(discovery.invalidEntries).toEqual([]);
    expect(reversed.fingerprint).toBe(discovery.fingerprint);
    expect(reversed.summary).toEqual(discovery.summary);
    expect(() => discoverCaptureImport({ files, limits: { ...limits, maxFiles: files.length - 1 } }))
      .toThrow(/file limit/i);
    expect(() => discoverCaptureImport({ files, limits: { ...limits, maxBytes: limits.maxBytes - 1 } }))
      .toThrow(/byte limit/i);

    const unsafe = discoverCaptureImport({ files: [
      ...files,
      file("Selected/assets/ICON-0.PNG"),
      file("../screenshots/apple/iphone/en/99.png"),
      file("Selected/assets/.private.png"),
    ] });
    expect(unsafe.captures).toHaveLength(40);
    expect(unsafe.assets).toHaveLength(199);
    expect(unsafe.invalidEntries.map(({ code }) => code).sort()).toEqual([
      "duplicate-path", "duplicate-path", "hidden-path", "unsafe-path",
    ]);
    expect(planCaptureImport({
      project: sampleProject(), layoutId: "default", destinationKind: "current-project", discovery: unsafe,
    }).canApply).toBe(false);
  });

  it("rejects the whole input when configured file or byte limits are exceeded", () => {
    expect(() => discoverCaptureImport({
      files: [file("apple/iphone/en/01.png"), file("apple/iphone/en/02.png")],
      limits: { maxFiles: 1, maxBytes: png.byteLength * 2, maxPathBytes: 1_024 },
    })).toThrow(/file limit/i);
    expect(() => discoverCaptureImport({
      files: [file("apple/iphone/en/01.png")],
      limits: { maxFiles: 2, maxBytes: png.byteLength - 1, maxPathBytes: 1_024 },
    })).toThrow(/byte limit/i);
  });
});
