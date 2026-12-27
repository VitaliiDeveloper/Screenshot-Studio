// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
"use client";

import { useCallback, useLayoutEffect, useRef, type Key, type ReactElement } from "react";
import type Konva from "konva";
import { Text, Rect, Ellipse, Image as KonvaImage, Group, Path, type KonvaNodeEvents } from "react-konva";
import {
  applyNodeFilter,
  realizeNodeConfig,
  type NodeConfig,
  type NodeFactory,
} from "@screenshot-studio/core/engine";

/** Editor-only props (interaction handlers, refs, hit-testing) layered over a node's config. */
export type StageNodeProps = Partial<Konva.NodeConfig> & KonvaNodeEvents & { ref?: (node: Konva.Node | null) => void };

type ImageNode = Extract<NodeConfig, { konva: "Image" }>;

/**
 * Render a NodeConfig through the core traversal the export renderer also uses, so the editor and
 * export realize the same tree. `rootProps` go on the root node only; `childProps` on every nested
 * node. Editor props are spread after the config and may only add interaction, never change pixels.
 */
export function renderKonvaNode(
  nodeConfig: NodeConfig,
  key: Key | undefined,
  rootProps: StageNodeProps,
  childProps: StageNodeProps,
): ReactElement {
  const props = (slot: number | undefined) => (slot === undefined ? rootProps : childProps);
  const keyOf = (slot: number | undefined) => slot ?? key;
  const factory: NodeFactory<ReactElement> = {
    Text: (node, slot) => <Text key={keyOf(slot)} {...node.config} {...props(slot)} />,
    Rect: (node, slot) => <Rect key={keyOf(slot)} {...node.config} {...props(slot)} />,
    Ellipse: (node, slot) => <Ellipse key={keyOf(slot)} {...node.config} {...props(slot)} />,
    Path: (node, slot) => <Path key={keyOf(slot)} {...node.config} {...props(slot)} />,
    Image: (node, slot) => (
      <FilteredKonvaImage key={keyOf(slot)} {...node.config} {...props(slot)} filter={node.filter} />
    ),
    Group: (node, children, slot) => (
      <Group key={keyOf(slot)} {...node.config} {...props(slot)}>
        {children}
      </Group>
    ),
  };
  return realizeNodeConfig(nodeConfig, factory);
}

/** Component form of `renderKonvaNode`, so editor refs and handlers travel as props. */
export function StageNode({
  nodeConfig,
  rootProps,
  childProps,
}: {
  nodeConfig: NodeConfig;
  rootProps: StageNodeProps;
  childProps: StageNodeProps;
}) {
  // The caller keys <StageNode>; the root element is its only child, so it needs no key of its own.
  return renderKonvaNode(nodeConfig, undefined, rootProps, childProps);
}

export function renderNodeConfigChild(child: NodeConfig, key: Key, listening: boolean, name?: string) {
  const props = { name, listening };
  return renderKonvaNode(child, key, props, props);
}

function FilteredKonvaImage({
  filter,
  ref,
  ...props
}: Konva.ImageConfig & StageNodeProps & { filter: ImageNode["filter"] }) {
  const imageRef = useRef<Konva.Image | null>(null);
  useLayoutEffect(() => {
    const node = imageRef.current;
    if (!node) return;
    applyNodeFilter(node, filter);
    node.getLayer()?.batchDraw();
    return () => {
      node.clearCache();
    };
  }, [filter]);

  const setRef = useCallback((node: Konva.Image | null) => {
    imageRef.current = node;
    ref?.(node);
  }, [ref]);

  return <KonvaImage ref={setRef} {...props} />;
}
