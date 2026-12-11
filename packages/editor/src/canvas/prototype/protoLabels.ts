// Where connectors' nodes and action badges go (CANVAS-PROTO-021), adapted from doop's
// `src/lib/protoLabels.ts`. Everything is in one space: the stage's px, so badges and nodes keep
// their size at every zoom.

export type Box = { x: number; y: number; width: number; height: number };

/** A hotspot whose interaction has no connector, waiting for its badge's place. */
export type BadgeAnchor = {
  /** The frame it is in: neighbours share a badge only inside one frame. */
  column: string;
  /** What the badge stands for; neighbours that do the same thing share one. */
  text: string;
  box: Box;
};

export type PlacedBadge<A extends BadgeAnchor> = { x: number; y: number; anchors: A[] };

export type BadgeMetrics = { size: number; gap: number; lift: number; space: number };

const overlaps = (a: Box, b: Box, pad = 0) =>
  a.x < b.x + b.width + pad &&
  b.x < a.x + a.width + pad &&
  a.y < b.y + b.height + pad &&
  b.y < a.y + a.height + pad;

const encloses = (outer: Box, inner: Box) =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;

const middle = (box: Box) => box.y + box.height / 2;
const rightOf = (box: Box) => box.x + box.width;

/** The rows tried around the preferred one, nearest first, down before up. */
const ROWS = [0, 1, -1, 2, -2, 3];
/** How many hotspots in a row a badge hops past before it gives up on them. */
const HOPS = 4;

/**
 * Badges just right of their hotspots, a little above the middle. Hotspots of one frame closer
 * than a badge that do the same thing share one, beside the rightmost. No two badges overlap:
 * each tries its spot, then the rows around it, then hops right past the hotspots in its way.
 */
export function layoutBadges<A extends BadgeAnchor>(
  anchors: readonly A[],
  spots: readonly Box[],
  { size, gap, lift, space }: BadgeMetrics,
): PlacedBadge<A>[] {
  const sorted = anchors.toSorted((a, b) => middle(a.box) - middle(b.box) || a.box.x - b.box.x);
  const groups: A[][] = [];
  for (const anchor of sorted) {
    const near = groups.find((g) => {
      const last = g.at(-1) as A;
      return (
        last.column === anchor.column &&
        last.text === anchor.text &&
        middle(anchor.box) - middle(last.box) < size
      );
    });
    if (near) near.push(anchor);
    else groups.push([anchor]);
  }

  const placed: PlacedBadge<A>[] = [];
  const square = (x: number, y: number): Box => ({ x, y, width: size, height: size });
  const clearOfBadges = (r: Box) => !placed.some((p) => overlaps(r, square(p.x, p.y), space));
  const step = size + space;

  for (const group of groups) {
    const lead = group.reduce((a, b) => (rightOf(b.box) > rightOf(a.box) ? b : a));
    const own = group.map((a) => a.box);
    const others = spots.filter((s) => !own.some((o) => encloses(s, o)));
    const want = { x: rightOf(lead.box) + gap, y: middle(lead.box) - lift - size / 2 };
    let spot: Box | undefined;
    let x = want.x;
    for (let hop = 0; hop <= HOPS && !spot; hop++) {
      spot = ROWS.map((row) => square(x, want.y + row * step)).find(
        (r) => clearOfBadges(r) && !others.some((s) => overlaps(r, s)),
      );
      const blockers = others.filter((s) => overlaps(square(x, want.y), s));
      if (!blockers.length) break;
      x = Math.max(...blockers.map(rightOf)) + gap;
    }
    if (!spot) {
      spot = square(want.x, want.y);
      while (!clearOfBadges(spot)) spot = square(want.x, spot.y + step);
    }
    placed.push({ x: spot.x, y: spot.y, anchors: group });
  }
  return placed;
}

export type NodeSpot = { x: number; y: number; r: number };

/**
 * The hollow node a connector leaves from: just outside the hotspot's right edge, or centred
 * in the gap, and smaller, when a neighbouring hotspot starts closer than its size.
 */
export function placeNode(
  box: Box,
  spots: readonly Box[],
  { radius, offset, stroke }: { radius: number; offset: number; stroke: number },
): NodeSpot {
  const edge = rightOf(box);
  const y = middle(box);
  const neighbour = Math.min(
    Infinity,
    ...spots.filter((s) => s.x >= edge && s.y <= y && s.y + s.height >= y).map((s) => s.x),
  );
  const want = edge + offset;
  if (neighbour - want >= radius + stroke / 2) return { x: want, y, r: radius };
  const room = Math.max(neighbour - edge, 0);
  return {
    x: edge + room / 2,
    y,
    r: Math.max(Math.min(radius, room / 2 - stroke / 2), radius / 2),
  };
}
