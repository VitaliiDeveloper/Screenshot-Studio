// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { realizeNodeConfig, type NodeFactory } from "./node-dispatch.js";
import type { NodeConfig } from "./node-types.js";

type Built = { kind: string; slot: number | undefined; filter?: unknown; children?: Built[] };

const recordingFactory: NodeFactory<Built> = {
  Text: (node, slot) => ({ kind: `Text:${node.config.text}`, slot }),
  Rect: (node, slot) => ({ kind: `Rect:${node.config.width}`, slot }),
  Ellipse: (_node, slot) => ({ kind: "Ellipse", slot }),
  Path: (_node, slot) => ({ kind: "Path", slot }),
  Image: (node, slot) => ({ kind: "Image", slot, filter: node.filter }),
  Group: (_node, children, slot) => ({ kind: "Group", slot, children }),
};

describe("realizeNodeConfig", () => {
  it("passes a root image filter to the factory exactly like a nested one", () => {
    const blur = { kind: "blur", radius: 12 } as const;
    const image: NodeConfig = { konva: "Image", config: { image: undefined }, filter: blur };

    expect(realizeNodeConfig(image, recordingFactory)).toEqual({ kind: "Image", slot: undefined, filter: blur });
    expect(realizeNodeConfig({ konva: "Group", config: {}, children: [image] }, recordingFactory))
      .toEqual({ kind: "Group", slot: undefined, children: [{ kind: "Image", slot: 0, filter: blur }] });
  });

  it("realizes children depth-first in array order with their index as the slot", () => {
    const tree: NodeConfig = {
      konva: "Group",
      config: {},
      children: [
        { konva: "Rect", config: { width: 4 } },
        {
          konva: "Group",
          config: {},
          children: [
            { konva: "Text", config: { text: "a" } },
            { konva: "Ellipse", config: { radiusX: 1, radiusY: 1 } },
          ],
        },
        { konva: "Path", config: {} },
      ],
    };

    expect(realizeNodeConfig(tree, recordingFactory)).toEqual({
      kind: "Group",
      slot: undefined,
      children: [
        { kind: "Rect:4", slot: 0 },
        {
          kind: "Group",
          slot: 1,
          children: [
            { kind: "Text:a", slot: 0 },
            { kind: "Ellipse", slot: 1 },
          ],
        },
        { kind: "Path", slot: 2 },
      ],
    });
  });
});
