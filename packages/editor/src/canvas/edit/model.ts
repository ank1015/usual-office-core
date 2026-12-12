// Reads of a frame's elements for element editing: the layer tree (CANVAS-EDIT-041) and the
// sibling walks (CANVAS-EDIT-008), from the engine's reads.
import type { Canvas } from '@usual-office/core/canvas';

import { fromEngine, type Layer } from './layers.ts';

/** The frame's layers (`canvas.layers`). */
export function layersOf(canvas: Canvas, frame: string): Layer[] {
  try {
    return withComponentNames(canvas, fromEngine(canvas.layers(frame)));
  } catch {
    return [];
  }
}

/** A main component's layer is named by its component, as Figma's (CANVAS-COMP-035). */
function withComponentNames(canvas: Canvas, layers: Layer[]): Layer[] {
  return layers.map((layer) => {
    const children = withComponentNames(canvas, layer.children);
    if (layer.component?.role !== 'main') return { ...layer, children };
    let name: string | undefined;
    try {
      name = canvas.component(layer.component.id).name;
    } catch {
      name = undefined;
    }
    return name
      ? { ...layer, label: name, detail: '', named: true, children }
      : { ...layer, children };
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
