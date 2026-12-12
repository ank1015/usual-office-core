// Lines and connectors as Shapes › Lines draws them (SLIDES-RIBBON-002), and their glue to
// other objects' connection sites (SLIDES-SHAPE-014).
import type { Deck, HandleView, ObjectView, Op } from '@usual-office/core/slides';

import type { Point } from './geometry.ts';
import type { SlidesBook } from './slidesBook.ts';

// By deck: two editors on a page each keep their own.
const connectionSitesCache = new WeakMap<
  Deck,
  { version: number; sites: Map<string, HandleView[]> }
>();

function cachedConnectionSites(book: SlidesBook, id: string): HandleView[] {
  const deck = book.deck;
  let entry = connectionSitesCache.get(deck);
  if (!entry || entry.version !== book.version) {
    entry = { version: book.version, sites: new Map() };
    connectionSitesCache.set(deck, entry);
  }
  const cached = entry.sites.get(id);
  if (cached !== undefined) return cached;
  let own: HandleView[];
  try {
    own = deck.connectionSites(id);
  } catch {
    own = [];
  }
  entry.sites.set(id, own);
  return own;
}

/** A Lines tool: its geometry, and its arrowheads (`arrow` at the end, `double` at both). */
export type LineTool = { geometry: string; ends: 'none' | 'arrow' | 'double' };

const LINE_GEOMETRIES = ['line', 'straightConnector1', 'bentConnector3', 'curvedConnector3'];

/** A Shapes gallery tool that draws a line from where the drag starts to where it ends. */
export function lineTool(tool: string | undefined): LineTool | undefined {
  if (!tool) return undefined;
  const [geometry = '', ends] = tool.split(':');
  if (!LINE_GEOMETRIES.includes(geometry)) return undefined;
  return { geometry, ends: ends === 'arrow' || ends === 'double' ? ends : 'none' };
}

/** A line's `line` spec for its arrowheads. */
export function lineEnds(tool: LineTool): Record<string, unknown> | undefined {
  if (tool.ends === 'none') return undefined;
  return {
    head: { type: tool.ends === 'double' ? 'triangle' : 'none' },
    tail: { type: 'triangle' },
  };
}

/** A connection site in slide px: its object and index. */
export type Site = { shape: string; site: number; x: number; y: number };

/** An object's connection sites in slide px. */
export function sitesOf(book: SlidesBook, o: ObjectView): Site[] {
  const own = cachedConnectionSites(book, o.id);
  if (own.length === 0) return [];
  const cx = o.width / 2;
  const cy = o.height / 2;
  const a = (o.rotation * Math.PI) / 180;
  return own.map((s, site) => {
    const x = o.flipH ? o.width - s.x : s.x;
    const y = o.flipV ? o.height - s.y : s.y;
    const dx = x - cx;
    const dy = y - cy;
    return {
      shape: o.id,
      site,
      x: o.x + cx + dx * Math.cos(a) - dy * Math.sin(a),
      y: o.y + cy + dx * Math.sin(a) + dy * Math.cos(a),
    };
  });
}

/** The objects a connector's end can glue to: the slide's own and those in its groups, not
 * lines. */
export function gluable(objects: readonly ObjectView[], not?: string): ObjectView[] {
  return objects.flatMap((o) => {
    if (o.hidden || o.id === not) return [];
    if (o.kind === 'group') return gluable(o.children, not);
    return o.kind === 'connector' || o.geometry === 'line' ? [] : [o];
  });
}

/** The site nearest a point, within `reach` slide px. */
export function siteNear(
  book: SlidesBook,
  objects: readonly ObjectView[],
  p: Point,
  reach: number,
): Site | undefined {
  let best: Site | undefined;
  let distance = reach;
  for (const o of objects) {
    for (const s of sitesOf(book, o)) {
      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (d <= distance) {
        distance = d;
        best = s;
      }
    }
  }
  return best;
}

/** The object whose box is under a point, front first, for showing its sites. */
export function objectUnder(objects: readonly ObjectView[], p: Point, reach: number) {
  return objects
    .toReversed()
    .find(
      (o) =>
        p.x >= o.x - reach &&
        p.x <= o.x + o.width + reach &&
        p.y >= o.y - reach &&
        p.y <= o.y + o.height + reach,
    );
}

/** Ops that take moved connectors off what they were glued to. */
export function unglued(objects: readonly ObjectView[], ids: Iterable<string>): Op[] {
  const moved = new Set(ids);
  return objects
    .filter((o) => o.kind === 'connector' && moved.has(o.id))
    .map((o) => ({
      type: 'updateShape',
      shape: o.id,
      set: { glue: { start: null, end: null } },
    }));
}
