// Reads of a frame's elements for element editing: the layer tree (CANVAS-EDIT-041) and the
// sibling walks (CANVAS-EDIT-008), from the engine's element reads.
import type { Canvas } from '@usual-office/core/canvas';

import { buildLayers, type Layer } from './layers.ts';

/** The frame's layers (the engine has no `canvas.layers` read yet: built here). */
export function layersOf(canvas: Canvas, frame: string): Layer[] {
  let tree;
  try {
    tree = canvas.elementTree(frame);
  } catch {
    return [];
  }
  return buildLayers(tree, {
    attributes: (id) => {
      try {
        return canvas.element(frame, id).attributes;
      } catch {
        return [];
      }
    },
    ownText: (id) => {
      try {
        return canvas
          .childNodes(frame, id)
          .map((n) => (n.kind === 'text' ? n.text : ''))
          .join('');
      } catch {
        return '';
      }
    },
  });
}

/** Each layer by id, with its parent layer (null at the root) and its siblings. */
export type LayerIndex = Map<string, { layer: Layer; parent: Layer | null; siblings: Layer[] }>;

export function indexLayers(layers: readonly Layer[]): LayerIndex {
  const index: LayerIndex = new Map();
  const walk = (list: Layer[], parent: Layer | null) => {
    for (const layer of list) {
      index.set(layer.id, { layer, parent, siblings: list });
      walk(layer.children, layer);
    }
  };
  walk([...layers], null);
  return index;
}

/** Whether an element (or an ancestor) is locked. */
export function isLocked(canvas: Canvas, frame: string, id: string): boolean {
  try {
    return canvas.element(frame, id).locked;
  } catch {
    return true;
  }
}

export function attributeOf(
  canvas: Canvas,
  frame: string,
  id: string,
  name: string,
): string | undefined {
  try {
    return canvas.element(frame, id).attributes.find((a) => a.name === name)?.value;
  } catch {
    return undefined;
  }
}

/** The body's id, where new elements go. */
export function bodyOf(canvas: Canvas, frame: string): string | undefined {
  try {
    return canvas.elementTree(frame).find((e) => e.tag === 'body' && e.namespace === 'html')?.id;
  } catch {
    return undefined;
  }
}

/** Ids in tree order. */
export function treeOrder(canvas: Canvas, frame: string, ids: readonly string[]): string[] {
  let order: Map<string, number>;
  try {
    order = new Map(canvas.elementTree(frame).map((e, i) => [e.id, i]));
  } catch {
    return [...ids];
  }
  return ids.toSorted((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}
