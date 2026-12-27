// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import type { NodeConfig } from "@screenshot-studio/core/engine";

vi.mock("react-konva", () => {
  const stub = (name: string) => Object.assign(() => null, { displayName: name });
  return {
    Text: stub("Text"),
    Rect: stub("Rect"),
    Ellipse: stub("Ellipse"),
    Image: stub("Image"),
    Group: stub("Group"),
    Path: stub("Path"),
  };
});

const { renderKonvaNode } = await import("./stage-node.js");

type Props = Record<string, unknown> & { children?: ReactElement[] };
const propsOf = (node: unknown) => (node as ReactElement<Props>).props;

describe("renderKonvaNode", () => {
  it("keeps the blur filter on a root image that also receives editor interaction props", () => {
    const blur = { kind: "blur", radius: 8 } as const;
    const image: NodeConfig = { konva: "Image", config: { image: undefined, width: 10 }, filter: blur };

    const props = propsOf(renderKonvaNode(image, "e1", { draggable: true, listening: true }, { listening: true }));

    expect(props).toMatchObject({ filter: blur, width: 10, draggable: true, listening: true });
  });

  it("applies root props to the root only and child props to every nested node", () => {
    const tree: NodeConfig = {
      konva: "Group",
      config: { x: 1 },
      children: [
        { konva: "Rect", config: { width: 2 } },
        { konva: "Image", config: { image: undefined }, filter: { kind: "blur", radius: 3 } },
      ],
    };

    const root = propsOf(renderKonvaNode(tree, "e1", { draggable: true, listening: true }, { listening: false }));
    const [rect, image] = root.children!.map(propsOf);

    expect(root).toMatchObject({ x: 1, draggable: true, listening: true });
    expect(rect).toEqual({ width: 2, listening: false });
    expect(image).toMatchObject({ filter: { kind: "blur", radius: 3 }, listening: false });
    expect(image).not.toHaveProperty("draggable");
  });
});
