// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createImageElement, createScreenshotElement } from "@screenshot-studio/core/model";
import { OfficialBezelSection } from "./OfficialBezelSection";

// Vitest compiles the Next.js-preserved JSX with the classic runtime for this Node-only render.
Object.assign(globalThis, { React });

describe("OfficialBezelSection", () => {
  it("offers the screen radius screenshots element bezel takes as --screen-radius, starting at 0", () => {
    const html = renderToStaticMarkup(React.createElement(OfficialBezelSection, {
      candidate: {
        screenId: "hero",
        bezel: createImageElement({ id: "bezel", assetUrl: "assets/bezels/phone.png" }),
        screenshot: createScreenshotElement({ id: "shot", assetUrl: "assets/screenshots/home.png" }),
      },
    }));

    const input = html.match(/<input type="number" aria-label="Screen radius"[^>]*>/)?.[0];
    expect(input).toContain("min=\"0\"");
    expect(input).toContain("value=\"0\"");
    expect(html).toContain("in pixels of the bezel image");
    expect(html).not.toContain("--screen-radius");
    expect(html).toContain("Compose bezel");
  });
});
