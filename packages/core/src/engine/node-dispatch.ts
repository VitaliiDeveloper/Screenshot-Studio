// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { assertNever } from "@screenshot-studio/core/model";
import type { NodeConfig } from "./node-types.js";

type NodeOf<K extends NodeConfig["konva"]> = Extract<NodeConfig, { konva: K }>;

/**
 * Index of the node inside its parent Group's children, or `undefined` for the root node.
 * Adapters use it to tell the root (which may carry interaction props) from nested nodes.
 */
export type NodeSlot = number | undefined;

/**
 * One builder per NodeConfig kind. Each builder receives the whole node, so per-kind contract
 * fields such as the Image `filter` reach every adapter instead of being dropped by one of them.
 */
export interface NodeFactory<T> {
  Text(node: NodeOf<"Text">, slot: NodeSlot): T;
  Rect(node: NodeOf<"Rect">, slot: NodeSlot): T;
  Ellipse(node: NodeOf<"Ellipse">, slot: NodeSlot): T;
  Path(node: NodeOf<"Path">, slot: NodeSlot): T;
  Image(node: NodeOf<"Image">, slot: NodeSlot): T;
  Group(node: NodeOf<"Group">, children: T[], slot: NodeSlot): T;
}

/**
 * The single NodeConfig traversal shared by the export renderer (imperative Konva) and the editor
 * stage (react-konva), so both realize the same tree with the same per-kind contract. Children are
 * realized depth-first in array order, which is their z-order.
 */
export function realizeNodeConfig<T>(node: NodeConfig, factory: NodeFactory<T>, slot?: NodeSlot): T {
  switch (node.konva) {
    case "Text":
      return factory.Text(node, slot);
    case "Rect":
      return factory.Rect(node, slot);
    case "Ellipse":
      return factory.Ellipse(node, slot);
    case "Path":
      return factory.Path(node, slot);
    case "Image":
      return factory.Image(node, slot);
    case "Group":
      return factory.Group(
        node,
        node.children.map((child, index) => realizeNodeConfig(child, factory, index)),
        slot,
      );
    default:
      return assertNever(node);
  }
}
