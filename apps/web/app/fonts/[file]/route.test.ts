// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultBuiltInFontsDirectory, startRenderHost } from "@screenshot-studio/cli/render-host-server";
import type { RunningServer } from "@screenshot-studio/cli/server";
import { BUILT_IN_FONTS_DIRECTORY } from "@screenshot-studio/core/fonts/files";
import { BUILT_IN_FONT_FILES } from "@screenshot-studio/core/model";
import { dynamic, dynamicParams, GET, generateStaticParams } from "./route.js";

const get = (file: string) => GET(new Request(`http://localhost/fonts/${file}`), { params: Promise.resolve({ file }) });

let cliHost: RunningServer;

beforeAll(async () => {
  // The CLI's own /render host with its default font directory, as `screenshots export` starts it.
  cliHost = await startRenderHost(undefined, { loadScript: async () => "" });
});

afterAll(async () => {
  await cliHost.stop();
});

describe("/fonts/[file]", () => {
  it("prerenders exactly the built-in catalog files and nothing else", () => {
    expect(dynamic).toBe("force-static");
    expect(dynamicParams).toBe(false);
    expect(generateStaticParams()).toEqual(BUILT_IN_FONT_FILES.map((file) => ({ file })));
  });

  it("serves the shared core bytes and headers the CLI render host serves at the same URL", async () => {
    // A source checkout's CLI reads the same core directory, so both /render hosts load identical files.
    expect(defaultBuiltInFontsDirectory()).toBe(BUILT_IN_FONTS_DIRECTORY);
    for (const file of BUILT_IN_FONT_FILES) {
      const [editor, cli] = await Promise.all([get(file), fetch(`${cliHost.url}/fonts/${file}`)]);
      const bytes = Buffer.from(await editor.arrayBuffer());

      expect(editor.status, file).toBe(200);
      expect(cli.status, file).toBe(200);
      expect(bytes.equals(await readFile(join(BUILT_IN_FONTS_DIRECTORY, file))), file).toBe(true);
      expect(bytes.equals(Buffer.from(await cli.arrayBuffer())), file).toBe(true);
      for (const header of ["content-type", "cache-control", "x-content-type-options"]) {
        expect(editor.headers.get(header), `${file} ${header}`).toBe(cli.headers.get(header));
      }
      expect(editor.headers.get("content-type"), file).toBe(file.endsWith(".ttf") ? "font/ttf" : "font/woff2");
    }
  });

  it("answers 404 for licenses and unknown names", async () => {
    expect((await get("OFL.txt")).status).toBe(404);
    expect((await get("missing-v1.woff2")).status).toBe(404);
  });
});
