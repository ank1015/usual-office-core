// The layers panel's element tree (CANVAS-EDIT-041), from the engine's `canvas.layers`: its
// filter, rows, ranges and drops. Pure.
import type { LayerEntry } from '@usual-office/core/canvas';

export type LayerKind =
  | 'svg'
  | 'image'
  | 'text'
  | 'ellipse'
  | 'group'
  | 'frame'
  | 'autoLayout'
  | 'autoLayoutColumn'
  | 'box';

const KINDS: ReadonlySet<string> = new Set<LayerKind>([
  'svg',
  'image',
  'text',
  'ellipse',
  'group',
  'frame',
  'autoLayout',
  'autoLayoutColumn',
]);

export interface Layer {
  id: string;
  tag: string;
  label: string;
  detail: string;
  kind: LayerKind;
  hidden: boolean;
  hiddenByAncestor: boolean;
  locked: boolean;
  ownLock: boolean;
  named: boolean;
  /** A component's main or an instance of it (CANVAS-COMP-035). */
  component?: { role: string; id: string };
  children: Layer[];
}

/** The engine's layers (`canvas.layers`, CANVAS-EDIT-041) as the panel keeps them. */
export function fromEngine(entries: readonly LayerEntry[]): Layer[] {
  return entries.map((e) => ({
    id: e.id,
    tag: e.tag,
    label: e.label,
    detail: e.detail ?? '',
    kind: (KINDS.has(e.kind) ? e.kind : 'box') as LayerKind,
    hidden: e.hidden,
    hiddenByAncestor: e.hiddenByAncestor,
    locked: e.locked,
    ownLock: e.ownLock,
    named: e.named,
    ...(e.component && { component: { role: e.component.role, id: e.component.id } }),
    children: fromEngine(e.children),
  }));
}

/** The rows whose label or detail match, with their ancestors. */
export function filterLayers(layers: readonly Layer[], query: string): Layer[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...layers];
  const out: Layer[] = [];
  for (const layer of layers) {
    const kids = filterLayers(layer.children, q);
    const hit = layer.label.toLowerCase().includes(q) || layer.detail.toLowerCase().includes(q);
    if (hit || kids.length > 0) out.push({ ...layer, children: hit ? layer.children : kids });
  }
  return out;
}

export interface Row {
  layer: Layer;
  depth: number;
  parent: string | null;
}

/** The visible rows, depth first, under open layers only (all open while filtering). */
export function flatten(layers: readonly Layer[], open: ReadonlySet<string>, all = false): Row[] {
  const out: Row[] = [];
  const walk = (list: readonly Layer[], depth: number, parent: string | null) => {
    for (const layer of list) {
      out.push({ layer, depth, parent });
      if (all || open.has(layer.id)) walk(layer.children, depth + 1, layer.id);
    }
  };
  walk(layers, 0, null);
  return out;
}

/** The ids from the root down to an id (to open them when it is picked). */
export function pathTo(layers: readonly Layer[], id: string): string[] | null {
  for (const layer of layers) {
    if (layer.id === id) return [id];
    const below = pathTo(layer.children, id);
    if (below) return [layer.id, ...below];
  }
  return null;
}

/** The rows between two ids, inclusive, in row order (Shift+click). */
export function rangeOf(rows: readonly Row[], from: string, to: string): string[] {
  const a = rows.findIndex((r) => r.layer.id === from);
  const b = rows.findIndex((r) => r.layer.id === to);
  if (a === -1 || b === -1) return [to];
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return rows.slice(lo, hi + 1).map((r) => r.layer.id);
}

/** Where a row drop goes: beside the row in its top or bottom 30 %, else into it. */
export function rowDrop(
  offset: number,
  height: number,
  container: boolean,
): 'before' | 'after' | 'into' {
  const f = height > 0 ? offset / height : 0.5;
  if (f < 0.3) return 'before';
  if (f > 0.7) return 'after';
  return container ? 'into' : f < 0.5 ? 'before' : 'after';
}

/** Eye: when all picked are hidden, show all; else hide all. Lock: unlock only when all locked. */
export function toggleAll(states: readonly boolean[]): boolean {
  return !(states.length > 0 && states.every(Boolean));
}
