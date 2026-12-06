// The layers panel's element tree (CANVAS-EDIT-041), built from the engine's element tree. Pure
// apart from the reads it is handed.

export type LayerKind = 'svg' | 'image' | 'text' | 'box';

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
  children: Layer[];
}

/** What the tree is built from: the engine's `elementTree` entries. */
export interface TreeItem {
  id: string;
  tag: string;
  namespace: 'html' | 'svg' | 'mathml';
  parent: string | undefined;
  name: string | undefined;
  locked: boolean;
  ownLock: boolean;
  hidden: boolean;
  hiddenByAncestor: boolean;
}

/** An element's attributes and child nodes, read on demand. */
export interface ElementReads {
  attributes(id: string): { name: string; value: string }[];
  /** Its direct text, joined. */
  ownText(id: string): string;
}

const NOT_LAYERS = new Set([
  'script',
  'style',
  'link',
  'meta',
  'title',
  'noscript',
  'template',
  'br',
  'wbr',
]);
const IMAGES = new Set(['img', 'picture', 'video', 'canvas']);

function attribute(list: { name: string; value: string }[], name: string): string | undefined {
  return list.find((a) => a.name === name)?.value;
}

/** At most 60 characters, cut to 57 plus "…". */
export function clip(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t;
}

export function buildLayers(items: readonly TreeItem[], reads: ElementReads): Layer[] {
  const body = items.find((i) => i.tag === 'body' && i.namespace === 'html');
  if (!body) return [];
  const children = new Map<string, TreeItem[]>();
  for (const item of items) {
    if (item.parent === undefined) continue;
    const list = children.get(item.parent);
    if (list) list.push(item);
    else children.set(item.parent, [item]);
  }
  const make = (item: TreeItem): Layer | null => {
    if (NOT_LAYERS.has(item.tag)) return null;
    const attrs = reads.attributes(item.id);
    if (attribute(attrs, 'data-uo-defs') !== undefined) return null;
    const svg = item.namespace === 'svg';
    const kids = svg
      ? []
      : (children.get(item.id) ?? []).map(make).filter((l): l is Layer => l !== null);
    const text = reads.ownText(item.id).trim();
    const elementKids = (children.get(item.id) ?? []).some((c) => !NOT_LAYERS.has(c.tag));
    const name = item.name ?? attribute(attrs, 'data-uo-name');
    const label = name ?? (!elementKids && text ? clip(text) : item.tag);
    const cls = (attribute(attrs, 'class') ?? '').trim().split(/\s+/)[0];
    const id = attribute(attrs, 'id');
    return {
      id: item.id,
      tag: item.tag,
      label,
      detail: cls ? `.${cls}` : id ? `#${id}` : '',
      kind: svg ? 'svg' : IMAGES.has(item.tag) ? 'image' : text ? 'text' : 'box',
      hidden: item.hidden,
      hiddenByAncestor: item.hiddenByAncestor,
      locked: item.locked,
      ownLock: item.ownLock,
      named: name !== undefined,
      children: kids,
    };
  };
  return (children.get(body.id) ?? []).map(make).filter((l): l is Layer => l !== null);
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
