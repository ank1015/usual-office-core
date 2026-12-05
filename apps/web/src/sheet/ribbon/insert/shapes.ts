// The outlines of Excel's preset shapes (the engine's `shapeCatalog`), as SVG paths for a box of
// any size: the same paths draw a shape on the sheet and its tile in the Shapes gallery. They
// follow Office's preset geometry with its default adjustments; the rarer ones are close to
// Office's, not exact.

/**
 * One part of a shape: filled with the shape's fill and outlined (`fill`), filled darker
 * (`shade`), filled without its outline (`plain`), or only outlined (`stroke`).
 */
export type ShapePart = { d: string; paint: 'fill' | 'shade' | 'plain' | 'stroke' };

export type ShapeGeometry = {
  parts: ShapePart[];
  /** A line or connector: no fill, its ends perhaps arrows. */
  line?: { start: boolean; end: boolean } | undefined;
};

type Pt = readonly [number, number];

const f = (n: number) => Math.round(n * 100) / 100;

/** A shape drawn in a box `w` × `h`: its points are fractions of the box. */
class Pen {
  readonly w: number;
  readonly h: number;
  /** The short side, for corners and arrowheads that keep their size whatever the box. */
  readonly ss: number;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.ss = Math.min(w, h);
  }
  x = (u: number) => f(u * this.w);
  y = (v: number) => f(v * this.h);
  /** A closed polygon of fractions of the box. */
  poly(points: Pt[], close = true) {
    return (
      points.map(([u, v], i) => `${i === 0 ? 'M' : 'L'}${this.x(u)} ${this.y(v)}`).join('') +
      (close ? 'Z' : '')
    );
  }
  /** A polygon of absolute points. */
  abs(points: Pt[], close = true) {
    return (
      points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${f(x)} ${f(y)}`).join('') +
      (close ? 'Z' : '')
    );
  }
  ellipse(cx = 0.5, cy = 0.5, rx = 0.5, ry = 0.5) {
    const [x, y, a, b] = [this.x(cx), this.y(cy), this.x(rx), this.y(ry)];
    return `M${f(x - a)} ${y}A${a} ${b} 0 1 0 ${f(x + a)} ${y}A${a} ${b} 0 1 0 ${f(x - a)} ${y}Z`;
  }
  /** A point on the box's inscribed ellipse at `deg` degrees (0 = right, clockwise). */
  on(deg: number, rx = 0.5, ry = 0.5, cx = 0.5, cy = 0.5): Pt {
    const r = (deg * Math.PI) / 180;
    return [(cx + rx * Math.cos(r)) * this.w, (cy + ry * Math.sin(r)) * this.h];
  }
  /** A regular polygon of `n` corners in the box, the first at the top. */
  regular(n: number, start = -90) {
    return this.abs(Array.from({ length: n }, (_, i) => this.on(start + (360 * i) / n)));
  }
  /** A star of `n` points, its inner corners at `inner` of the outer radius. */
  star(n: number, inner: number) {
    return this.abs(
      Array.from({ length: n * 2 }, (_, i) => {
        const r = i % 2 === 0 ? 0.5 : 0.5 * inner;
        return this.on(-90 + (180 * i) / n, r, r);
      }),
    );
  }
  /** A rectangle with each corner rounded (`r`), snipped (negative `r`), or square (0). */
  corners(tl: number, tr: number, br: number, bl: number, x0 = 0, y0 = 0, x1 = 1, y1 = 1) {
    const [l, t, r, b] = [this.x(x0), this.y(y0), this.x(x1), this.y(y1)];
    const k = (n: number) => f(Math.abs(n) * this.ss);
    const arc = (n: number, x: number, y: number) =>
      n > 0 ? `A${k(n)} ${k(n)} 0 0 1 ${f(x)} ${f(y)}` : `L${f(x)} ${f(y)}`;
    return (
      `M${f(l + k(tl))} ${t}L${f(r - k(tr))} ${t}${arc(tr, r, t + k(tr))}` +
      `L${r} ${f(b - k(br))}${arc(br, r - k(br), b)}` +
      `L${f(l + k(bl))} ${b}${arc(bl, l, b - k(bl))}` +
      `L${l} ${f(t + k(tl))}${arc(tl, l + k(tl), t)}Z`
    );
  }
  rect(x0 = 0, y0 = 0, x1 = 1, y1 = 1) {
    return this.poly([
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ]);
  }
}

const fill = (d: string): ShapePart => ({ d, paint: 'fill' });
const shade = (d: string): ShapePart => ({ d, paint: 'shade' });
const stroke = (d: string): ShapePart => ({ d, paint: 'stroke' });

/** Turns points of a right-pointing outline to point another way. */
function turned(points: Pt[], to: 'right' | 'left' | 'up' | 'down'): Pt[] {
  return points.map(([u, v]) => {
    switch (to) {
      case 'left':
        return [1 - u, v];
      case 'down':
        return [v, u];
      case 'up':
        return [v, 1 - u];
      default:
        return [u, v];
    }
  });
}

function blockArrow(p: Pen, to: 'right' | 'left' | 'up' | 'down') {
  const along = to === 'up' || to === 'down' ? p.h : p.w;
  const hx = 1 - Math.min((0.5 * p.ss) / along, 0.9);
  return p.poly(
    turned(
      [
        [0, 0.25],
        [hx, 0.25],
        [hx, 0],
        [1, 0.5],
        [hx, 1],
        [hx, 0.75],
        [0, 0.75],
      ],
      to,
    ),
  );
}

function doubleArrow(p: Pen, vertical: boolean) {
  const along = vertical ? p.h : p.w;
  const hx = Math.min((0.5 * p.ss) / along, 0.45);
  const pts: Pt[] = [
    [0, 0.5],
    [hx, 0],
    [hx, 0.25],
    [1 - hx, 0.25],
    [1 - hx, 0],
    [1, 0.5],
    [1 - hx, 1],
    [1 - hx, 0.75],
    [hx, 0.75],
    [hx, 1],
  ];
  return p.poly(vertical ? turned(pts, 'down') : pts);
}

function wave(p: Pen, top: number, bottom: number, double = false) {
  const a = 0.125 * (double ? 0.8 : 1);
  const [l, r] = [p.x(0), p.x(1)];
  const q = (x: number) => p.x(x);
  const tY = p.y(top);
  const bY = p.y(bottom);
  const up = p.y(a);
  const curve = (y: number, from: number, to: number, sign: number) => {
    if (!double) {
      const mid = (from + to) / 2;
      return `C${q(from + (mid - from) / 2)} ${f(y - sign * up)} ${q(mid)} ${f(y - sign * up)} ${q(mid)} ${y}S${q(to - (to - mid) / 2)} ${f(y + sign * up)} ${q(to)} ${y}`;
    }
    const step = (to - from) / 4;
    let d = '';
    for (let i = 0; i < 4; i++) {
      const s = i % 2 === 0 ? sign : -sign;
      const x0 = from + step * i;
      d += `Q${q(x0 + step / 2)} ${f(y - s * up)} ${q(x0 + step)} ${y}`;
    }
    return d;
  };
  return `M${l} ${tY}${curve(tY, 0, 1, 1)}L${r} ${bY}${curve(bY, 1, 0, 1)}Z`;
}

function cloud(p: Pen) {
  // Bumps around an ellipse, as Office's cloud.
  const bumps = 10;
  const pts = Array.from({ length: bumps }, (_, i) => p.on(-90 + (360 * i) / bumps, 0.42, 0.4));
  const [first] = pts;
  if (first === undefined) return '';
  let d = `M${f(first[0])} ${f(first[1])}`;
  for (let i = 1; i <= bumps; i++) {
    const to = pts[i % bumps] ?? first;
    const mid = p.on(-90 + (360 * (i - 0.5)) / bumps, 0.56, 0.54);
    d += `Q${f(mid[0])} ${f(mid[1])} ${f(to[0])} ${f(to[1])}`;
  }
  return `${d}Z`;
}

function explosion(p: Pen, points: Pt[]) {
  return p.poly(points);
}

function heart(p: Pen) {
  const [x, y] = [p.x, p.y];
  return (
    `M${x(0.5)} ${y(0.25)}C${x(0.5)} ${y(-0.05)} ${x(0)} ${y(-0.05)} ${x(0.02)} ${y(0.3)}` +
    `C${x(0.04)} ${y(0.6)} ${x(0.4)} ${y(0.75)} ${x(0.5)} ${y(1)}` +
    `C${x(0.6)} ${y(0.75)} ${x(0.96)} ${y(0.6)} ${x(0.98)} ${y(0.3)}` +
    `C${x(1)} ${y(-0.05)} ${x(0.5)} ${y(-0.05)} ${x(0.5)} ${y(0.25)}Z`
  );
}

function moon(p: Pen) {
  const [x, y] = [p.x, p.y];
  return `M${x(1)} ${y(0)}A${x(1)} ${y(0.5)} 0 0 0 ${x(1)} ${y(1)}A${x(0.5)} ${y(0.5)} 0 0 1 ${x(1)} ${y(0)}Z`;
}

function sun(p: Pen) {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const a = i * 45;
    const tip = p.on(a, 0.5, 0.5);
    const l = p.on(a - 9, 0.34, 0.34);
    const r = p.on(a + 9, 0.34, 0.34);
    return p.abs([l, tip, r]);
  });
  return [p.ellipse(0.5, 0.5, 0.25, 0.25), ...rays].join('');
}

function smiley(p: Pen) {
  const [x, y] = [p.x, p.y];
  return [
    fill(p.ellipse()),
    shade(p.ellipse(0.34, 0.37, 0.05, 0.05)),
    shade(p.ellipse(0.66, 0.37, 0.05, 0.05)),
    stroke(`M${x(0.27)} ${y(0.68)}Q${x(0.5)} ${y(0.82)} ${x(0.73)} ${y(0.68)}`),
  ];
}

function lightning(p: Pen) {
  return p.poly([
    [0.39, 0],
    [0.59, 0.27],
    [0.52, 0.31],
    [0.74, 0.55],
    [0.67, 0.58],
    [1, 1],
    [0.46, 0.66],
    [0.54, 0.62],
    [0.24, 0.43],
    [0.33, 0.38],
    [0, 0.17],
  ]);
}

function brace(p: Pen, side: 'left' | 'right', top = 0, bottom = 1, x0 = 0, x1 = 1) {
  const [y0, y1] = [p.y(top), p.y(bottom)];
  const ym = f((y0 + y1) / 2);
  const k = f(Math.min(p.h * 0.08, (y1 - y0) / 4));
  const [a, m, b] =
    side === 'left'
      ? [p.x(x1), p.x((x0 + x1) / 2), p.x(x0)]
      : [p.x(x0), p.x((x0 + x1) / 2), p.x(x1)];
  return `M${a} ${y0}Q${m} ${y0} ${m} ${f(y0 + k)}L${m} ${f(ym - k)}Q${m} ${ym} ${b} ${ym}Q${m} ${ym} ${m} ${f(ym + k)}L${m} ${f(y1 - k)}Q${m} ${y1} ${a} ${y1}`;
}

function bracket(p: Pen, side: 'left' | 'right', x0 = 0, x1 = 1) {
  const k = f(Math.min(p.h * 0.08, p.w));
  const [a, b] = side === 'left' ? [p.x(x1), p.x(x0)] : [p.x(x0), p.x(x1)];
  const [t, bt] = [p.y(0), p.y(1)];
  return `M${a} ${t}Q${b} ${t} ${b} ${f(t + k)}L${b} ${f(bt - k)}Q${b} ${bt} ${a} ${bt}`;
}

function cylinder(p: Pen, vertical = true) {
  if (vertical) {
    const ry = Math.min(0.12, (0.25 * p.w) / p.h);
    const [x, y] = [p.x, p.y];
    return [
      fill(
        `M${x(0)} ${y(ry)}A${x(0.5)} ${y(ry)} 0 0 1 ${x(1)} ${y(ry)}L${x(1)} ${y(1 - ry)}A${x(0.5)} ${y(ry)} 0 0 1 ${x(0)} ${y(1 - ry)}Z`,
      ),
      shade(p.ellipse(0.5, ry, 0.5, ry)),
    ];
  }
  const rx = Math.min(0.12, (0.25 * p.h) / p.w);
  const [x, y] = [p.x, p.y];
  return [
    fill(
      `M${x(rx)} ${y(0)}L${x(1 - rx)} ${y(0)}A${x(rx)} ${y(0.5)} 0 0 1 ${x(1 - rx)} ${y(1)}L${x(rx)} ${y(1)}A${x(rx)} ${y(0.5)} 0 0 1 ${x(rx)} ${y(0)}Z`,
    ),
    shade(p.ellipse(1 - rx, 0.5, rx, 0.5)),
  ];
}

function document(p: Pen, x0 = 0, y0 = 0, x1 = 1, y1 = 1) {
  const [l, t, r, b] = [p.x(x0), p.y(y0), p.x(x1), p.y(y1)];
  const wv = f((b - t) * 0.12);
  const mid = f((l + r) / 2);
  return `M${l} ${t}L${r} ${t}L${r} ${f(b - wv)}Q${f((mid + r) / 2)} ${f(b - 2.2 * wv)} ${mid} ${f(b - wv)}T${l} ${f(b - wv)}Z`;
}

function callout(p: Pen, body: string, tail: Pt[]): ShapePart[] {
  return [fill(`${body}${p.poly(tail)}`)];
}

function lineCallout(p: Pen, n: 1 | 2 | 3, border: boolean, accent: boolean): ShapePart[] {
  const box = p.rect(0.3, 0, 1, 0.7);
  const leader: Pt[] =
    n === 1
      ? [
          [0.3, 0.35],
          [0, 1],
        ]
      : n === 2
        ? [
            [0.3, 0.35],
            [0.15, 0.35],
            [0, 1],
          ]
        : [
            [0.3, 0.35],
            [0.2, 0.35],
            [0.1, 0.7],
            [0, 1],
          ];
  const parts: ShapePart[] = [
    { d: box, paint: border ? 'fill' : 'plain' },
    stroke(p.poly(leader, false)),
  ];
  if (accent)
    parts.push(
      stroke(
        p.poly(
          [
            [0.27, 0],
            [0.27, 0.7],
          ],
          false,
        ),
      ),
    );
  return parts;
}

function ribbon(p: Pen, up: boolean): ShapePart[] {
  const flip = (pts: Pt[]): Pt[] => (up ? pts.map(([u, v]) => [u, 1 - v]) : pts);
  const body = flip([
    [0.2, 0],
    [0.8, 0],
    [0.8, 0.75],
    [0.2, 0.75],
  ]);
  const left = flip([
    [0, 0.25],
    [0.2, 0.25],
    [0.2, 1],
    [0, 1],
    [0.08, 0.62],
  ]);
  const right = flip([
    [1, 0.25],
    [0.8, 0.25],
    [0.8, 1],
    [1, 1],
    [0.92, 0.62],
  ]);
  return [shade(p.poly(left)), shade(p.poly(right)), fill(p.poly(body))];
}

function scroll(p: Pen, vertical: boolean): ShapePart[] {
  if (vertical)
    return [
      fill(p.corners(0.06, 0.06, 0.06, 0.06, 0.1, 0.06, 0.9, 0.94)),
      shade(p.ellipse(0.2, 0.06, 0.1, 0.06)),
      shade(p.ellipse(0.8, 0.94, 0.1, 0.06)),
    ];
  return [
    fill(p.corners(0.06, 0.06, 0.06, 0.06, 0.06, 0.1, 0.94, 0.9)),
    shade(p.ellipse(0.06, 0.8, 0.06, 0.1)),
    shade(p.ellipse(0.94, 0.2, 0.06, 0.1)),
  ];
}

function curvedArrow(p: Pen, to: 'right' | 'left' | 'up' | 'down'): string {
  // A thick quarter-turn arrow: a band along an arc, with its head.
  const [x, y] = [p.x, p.y];
  const base = `M${x(0)} ${y(1)}C${x(0)} ${y(0.4)} ${x(0.4)} ${y(0.15)} ${x(0.7)} ${y(0.15)}L${x(0.7)} ${y(0)}L${x(1)} ${y(0.3)}L${x(0.7)} ${y(0.6)}L${x(0.7)} ${y(0.45)}C${x(0.5)} ${y(0.45)} ${x(0.3)} ${y(0.6)} ${x(0.3)} ${y(1)}Z`;
  const transforms = {
    right: base,
    left: mirrorPath(base, p.w, p.h, true, false),
    up: mirrorPath(base, p.w, p.h, false, true),
    down: base,
  };
  return transforms[to];
}

/** A path mirrored in its box, horizontally or vertically: its numbers flipped. */
function mirrorPath(d: string, w: number, h: number, horizontal: boolean, vertical: boolean) {
  let i = 0;
  return d.replace(/-?\d+(?:\.\d+)?/g, (n) => {
    const v = Number(n);
    const isX = i++ % 2 === 0;
    if (isX && horizontal) return String(f(w - v));
    if (!isX && vertical) return String(f(h - v));
    return n;
  });
}

const one = (d: string): ShapeGeometry => ({ parts: [fill(d)] });
const many = (...parts: ShapePart[]): ShapeGeometry => ({ parts });

const RECTANGLES = new Set(['Rectangle', 'Flowchart: Process', 'Text Box']);

/** The geometry of a shape of the catalog, in a box of `w` × `h`. */
export function shapeGeometry(name: string, w: number, h: number): ShapeGeometry {
  const p = new Pen(Math.max(w, 0.01), Math.max(h, 0.01));
  const [x, y] = [p.x, p.y];
  if (RECTANGLES.has(name)) return one(p.rect());
  switch (name) {
    // Lines
    case 'Line':
    case 'Arrow':
    case 'Double Arrow':
      return {
        parts: [stroke(`M0 0L${x(1)} ${y(1)}`)],
        line: { start: name === 'Double Arrow', end: name !== 'Line' },
      };
    case 'Elbow Connector':
    case 'Elbow Arrow Connector':
    case 'Elbow Double-Arrow Connector':
      return {
        parts: [stroke(`M0 0L${x(0.5)} 0L${x(0.5)} ${y(1)}L${x(1)} ${y(1)}`)],
        line: { start: name.includes('Double'), end: name !== 'Elbow Connector' },
      };
    case 'Curved Connector':
    case 'Curved Arrow Connector':
    case 'Curved Double-Arrow Connector':
      return {
        parts: [stroke(`M0 0C${x(0.5)} 0 ${x(0.5)} ${y(1)} ${x(1)} ${y(1)}`)],
        line: { start: name.includes('Double'), end: name !== 'Curved Connector' },
      };
    // Rectangles
    case 'Rounded Rectangle':
    case 'Flowchart: Alternate Process':
      return one(p.corners(0.1667, 0.1667, 0.1667, 0.1667));
    case 'Snip Single Corner Rectangle':
      return one(p.corners(0, -0.1667, 0, 0));
    case 'Snip Same Side Corner Rectangle':
      return one(p.corners(-0.1667, -0.1667, 0, 0));
    case 'Snip Diagonal Corner Rectangle':
      return one(p.corners(-0.1667, 0, -0.1667, 0));
    case 'Snip and Round Single Corner Rectangle':
      return one(p.corners(0.1667, -0.1667, 0, 0));
    case 'Round Single Corner Rectangle':
      return one(p.corners(0, 0.1667, 0, 0));
    case 'Round Same Side Corner Rectangle':
      return one(p.corners(0.1667, 0.1667, 0, 0));
    case 'Round Diagonal Corner Rectangle':
      return one(p.corners(0.1667, 0, 0.1667, 0));
    // Basic shapes
    case 'Oval':
    case 'Flowchart: Connector':
      return one(p.ellipse());
    case 'Isosceles Triangle':
    case 'Flowchart: Extract':
      return one(
        p.poly([
          [0.5, 0],
          [1, 1],
          [0, 1],
        ]),
      );
    case 'Flowchart: Merge':
      return one(
        p.poly([
          [0, 0],
          [1, 0],
          [0.5, 1],
        ]),
      );
    case 'Right Triangle':
      return one(
        p.poly([
          [0, 0],
          [1, 1],
          [0, 1],
        ]),
      );
    case 'Parallelogram':
    case 'Flowchart: Data':
      return one(
        p.poly([
          [0.25, 0],
          [1, 0],
          [0.75, 1],
          [0, 1],
        ]),
      );
    case 'Trapezoid':
      return one(
        p.poly([
          [0.25, 0],
          [0.75, 0],
          [1, 1],
          [0, 1],
        ]),
      );
    case 'Flowchart: Manual Operation':
      return one(
        p.poly([
          [0, 0],
          [1, 0],
          [0.8, 1],
          [0.2, 1],
        ]),
      );
    case 'Diamond':
    case 'Flowchart: Decision':
      return one(
        p.poly([
          [0.5, 0],
          [1, 0.5],
          [0.5, 1],
          [0, 0.5],
        ]),
      );
    case 'Pentagon':
      return one(p.regular(5));
    case 'Hexagon':
    case 'Flowchart: Preparation':
      return one(
        p.poly([
          [0.25, 0],
          [0.75, 0],
          [1, 0.5],
          [0.75, 1],
          [0.25, 1],
          [0, 0.5],
        ]),
      );
    case 'Heptagon':
      return one(p.regular(7));
    case 'Octagon':
      return one(
        p.poly([
          [0.29, 0],
          [0.71, 0],
          [1, 0.29],
          [1, 0.71],
          [0.71, 1],
          [0.29, 1],
          [0, 0.71],
          [0, 0.29],
        ]),
      );
    case 'Decagon':
      return one(p.regular(10, 0));
    case 'Dodecagon':
      return one(p.regular(12, -75));
    case 'Pie': {
      const [sx, sy] = p.on(0);
      const [ex, ey] = p.on(-90);
      return one(
        `M${x(0.5)} ${y(0.5)}L${f(sx)} ${f(sy)}A${x(0.5)} ${y(0.5)} 0 1 1 ${f(ex)} ${f(ey)}Z`,
      );
    }
    case 'Chord': {
      const [sx, sy] = p.on(45);
      const [ex, ey] = p.on(-90 - 45 + 360);
      return one(`M${f(sx)} ${f(sy)}A${x(0.5)} ${y(0.5)} 0 1 1 ${f(ex)} ${f(ey)}Z`);
    }
    case 'Teardrop':
      return one(
        `M${x(0)} ${y(0.5)}A${x(0.5)} ${y(0.5)} 0 0 1 ${x(0.5)} ${y(0)}L${x(1)} ${y(0)}L${x(1)} ${y(0.5)}A${x(0.5)} ${y(0.5)} 0 1 1 ${x(0)} ${y(0.5)}Z`,
      );
    case 'Frame': {
      const t = (0.125 * p.ss) / p.w;
      const u = (0.125 * p.ss) / p.h;
      return one(`${p.rect()}${p.rect(t, u, 1 - t, 1 - u)}`);
    }
    case 'Half Frame': {
      const t = (0.33 * p.ss) / p.w;
      const u = (0.33 * p.ss) / p.h;
      return one(
        p.poly([
          [0, 0],
          [1, 0],
          [1 - t * 0.6, u],
          [t, u],
          [t, 1 - u * 0.6],
          [0, 1],
        ]),
      );
    }
    case 'L-Shape':
      return one(
        p.poly([
          [0, 0],
          [0.5, 0],
          [0.5, 0.5],
          [1, 0.5],
          [1, 1],
          [0, 1],
        ]),
      );
    case 'Diagonal Stripe':
      return one(
        p.poly([
          [0, 0.5],
          [0.5, 0],
          [1, 0],
          [0, 1],
        ]),
      );
    case 'Cross':
    case 'Plus':
      return one(
        p.poly(
          name === 'Plus'
            ? [
                [0.38, 0.12],
                [0.62, 0.12],
                [0.62, 0.38],
                [0.88, 0.38],
                [0.88, 0.62],
                [0.62, 0.62],
                [0.62, 0.88],
                [0.38, 0.88],
                [0.38, 0.62],
                [0.12, 0.62],
                [0.12, 0.38],
                [0.38, 0.38],
              ]
            : [
                [0.25, 0],
                [0.75, 0],
                [0.75, 0.25],
                [1, 0.25],
                [1, 0.75],
                [0.75, 0.75],
                [0.75, 1],
                [0.25, 1],
                [0.25, 0.75],
                [0, 0.75],
                [0, 0.25],
                [0.25, 0.25],
              ],
        ),
      );
    case 'Plaque': {
      const k = f(0.16 * p.ss);
      return one(
        `M${k} 0L${f(p.w - k)} 0A${k} ${k} 0 0 0 ${p.w} ${k}L${p.w} ${f(p.h - k)}A${k} ${k} 0 0 0 ${f(p.w - k)} ${p.h}L${k} ${p.h}A${k} ${k} 0 0 0 0 ${f(p.h - k)}L0 ${k}A${k} ${k} 0 0 0 ${k} 0Z`,
      );
    }
    case 'Can':
    case 'Flowchart: Magnetic Disk':
      return many(...cylinder(p));
    case 'Flowchart: Direct Access Storage':
      return many(...cylinder(p, false));
    case 'Cube': {
      const d = 0.25 * p.ss;
      const [W, H] = [p.w, p.h];
      return many(
        fill(
          p.abs([
            [0, d],
            [W - d, d],
            [W - d, H],
            [0, H],
          ]),
        ),
        shade(
          p.abs([
            [0, d],
            [d, 0],
            [W, 0],
            [W - d, d],
          ]),
        ),
        shade(
          p.abs([
            [W - d, d],
            [W, 0],
            [W, H - d],
            [W - d, H],
          ]),
        ),
      );
    }
    case 'Bevel': {
      const t = (0.125 * p.ss) / p.w;
      const u = (0.125 * p.ss) / p.h;
      return many(
        shade(p.rect()),
        fill(p.rect(t, u, 1 - t, 1 - u)),
        stroke(
          p.poly(
            [
              [0, 0],
              [t, u],
            ],
            false,
          ) +
            p.poly(
              [
                [1, 0],
                [1 - t, u],
              ],
              false,
            ) +
            p.poly(
              [
                [1, 1],
                [1 - t, 1 - u],
              ],
              false,
            ) +
            p.poly(
              [
                [0, 1],
                [t, 1 - u],
              ],
              false,
            ),
        ),
      );
    }
    case 'Donut':
      return one(`${p.ellipse()}${p.ellipse(0.5, 0.5, 0.25, 0.25)}`);
    case '"No" Symbol': {
      const a = p.on(-135, 0.35, 0.35);
      const b = p.on(45, 0.35, 0.35);
      return many(
        fill(`${p.ellipse()}${p.ellipse(0.5, 0.5, 0.36, 0.36)}`),
        fill(
          p.abs([
            [a[0] + 0.04 * p.w, a[1] - 0.04 * p.h],
            [b[0] + 0.04 * p.w, b[1] - 0.04 * p.h],
            [b[0] - 0.04 * p.w, b[1] + 0.04 * p.h],
            [a[0] - 0.04 * p.w, a[1] + 0.04 * p.h],
          ]),
        ),
      );
    }
    case 'Block Arc':
      return one(
        `M${x(0)} ${y(0.5)}A${x(0.5)} ${y(0.5)} 0 0 1 ${x(1)} ${y(0.5)}L${x(0.75)} ${y(0.5)}A${x(0.25)} ${y(0.25)} 0 0 0 ${x(0.25)} ${y(0.5)}Z`,
      );
    case 'Folded Corner': {
      const k = 0.1667 * p.ss;
      const [W, H] = [p.w, p.h];
      return many(
        fill(
          p.abs([
            [0, 0],
            [W, 0],
            [W, H - k],
            [W - k, H],
            [0, H],
          ]),
        ),
        shade(
          p.abs([
            [W, H - k],
            [W - k * 0.8, H - k * 0.8],
            [W - k, H],
          ]),
        ),
      );
    }
    case 'Smiley Face':
      return many(...smiley(p));
    case 'Heart':
      return one(heart(p));
    case 'Lightning Bolt':
      return one(lightning(p));
    case 'Sun':
      return one(sun(p));
    case 'Moon':
      return one(moon(p));
    case 'Cloud':
      return one(cloud(p));
    case 'Arc':
      return { parts: [stroke(`M${x(0.5)} 0A${x(0.5)} ${y(0.5)} 0 0 1 ${x(1)} ${y(0.5)}`)] };
    case 'Double Bracket':
      return {
        parts: [
          fill(p.corners(0.1667, 0.1667, 0.1667, 0.1667)),
          stroke(bracket(p, 'left', 0, 0.2) + bracket(p, 'right', 0.8, 1)),
        ],
      };
    case 'Double Brace':
      return {
        parts: [
          fill(p.corners(0.1667, 0.1667, 0.1667, 0.1667)),
          stroke(brace(p, 'left', 0, 1, 0, 0.2) + brace(p, 'right', 0, 1, 0.8, 1)),
        ],
      };
    case 'Left Bracket':
      return { parts: [stroke(bracket(p, 'left'))] };
    case 'Right Bracket':
      return { parts: [stroke(bracket(p, 'right'))] };
    case 'Left Brace':
      return { parts: [stroke(brace(p, 'left'))] };
    case 'Right Brace':
      return { parts: [stroke(brace(p, 'right'))] };
    // Block arrows
    case 'Right Arrow':
      return one(blockArrow(p, 'right'));
    case 'Left Arrow':
      return one(blockArrow(p, 'left'));
    case 'Up Arrow':
      return one(blockArrow(p, 'up'));
    case 'Down Arrow':
      return one(blockArrow(p, 'down'));
    case 'Left-Right Arrow':
      return one(doubleArrow(p, false));
    case 'Up-Down Arrow':
      return one(doubleArrow(p, true));
    case 'Quad Arrow':
      return one(
        p.poly([
          [0, 0.5],
          [0.2, 0.3],
          [0.2, 0.42],
          [0.42, 0.42],
          [0.42, 0.2],
          [0.3, 0.2],
          [0.5, 0],
          [0.7, 0.2],
          [0.58, 0.2],
          [0.58, 0.42],
          [0.8, 0.42],
          [0.8, 0.3],
          [1, 0.5],
          [0.8, 0.7],
          [0.8, 0.58],
          [0.58, 0.58],
          [0.58, 0.8],
          [0.7, 0.8],
          [0.5, 1],
          [0.3, 0.8],
          [0.42, 0.8],
          [0.42, 0.58],
          [0.2, 0.58],
          [0.2, 0.7],
        ]),
      );
    case 'Left-Right-Up Arrow':
      return one(
        p.poly([
          [0, 0.75],
          [0.2, 0.55],
          [0.2, 0.68],
          [0.43, 0.68],
          [0.43, 0.2],
          [0.3, 0.2],
          [0.5, 0],
          [0.7, 0.2],
          [0.57, 0.2],
          [0.57, 0.68],
          [0.8, 0.68],
          [0.8, 0.55],
          [1, 0.75],
          [0.8, 0.95],
          [0.8, 0.82],
          [0.2, 0.82],
          [0.2, 0.95],
        ]),
      );
    case 'Bent Arrow':
      return one(
        `M${x(0)} ${y(1)}L${x(0)} ${y(0.55)}Q${x(0)} ${y(0.25)} ${x(0.3)} ${y(0.25)}L${x(0.7)} ${y(0.25)}L${x(0.7)} ${y(0)}L${x(1)} ${y(0.38)}L${x(0.7)} ${y(0.75)}L${x(0.7)} ${y(0.5)}L${x(0.35)} ${y(0.5)}Q${x(0.25)} ${y(0.5)} ${x(0.25)} ${y(0.6)}L${x(0.25)} ${y(1)}Z`,
      );
    case 'U-Turn Arrow':
      return one(
        `M${x(0)} ${y(1)}L${x(0)} ${y(0.4)}A${x(0.4)} ${y(0.4)} 0 0 1 ${x(0.8)} ${y(0.4)}L${x(0.8)} ${y(0.55)}L${x(1)} ${y(0.55)}L${x(0.68)} ${y(0.85)}L${x(0.36)} ${y(0.55)}L${x(0.56)} ${y(0.55)}L${x(0.56)} ${y(0.4)}A${x(0.16)} ${y(0.16)} 0 0 0 ${x(0.24)} ${y(0.4)}L${x(0.24)} ${y(1)}Z`,
      );
    case 'Left-Up Arrow':
      return one(
        p.poly([
          [0, 0.75],
          [0.2, 0.55],
          [0.2, 0.68],
          [0.68, 0.68],
          [0.68, 0.2],
          [0.55, 0.2],
          [0.75, 0],
          [0.95, 0.2],
          [0.82, 0.2],
          [0.82, 0.82],
          [0.2, 0.82],
          [0.2, 0.95],
        ]),
      );
    case 'Bent-Up Arrow':
      return one(
        p.poly([
          [0, 0.75],
          [0.68, 0.75],
          [0.68, 0.25],
          [0.55, 0.25],
          [0.75, 0],
          [0.95, 0.25],
          [0.82, 0.25],
          [0.82, 1],
          [0, 1],
        ]),
      );
    case 'Curved Right Arrow':
      return one(curvedArrow(p, 'right'));
    case 'Curved Left Arrow':
      return one(curvedArrow(p, 'left'));
    case 'Curved Up Arrow':
      return one(curvedArrow(p, 'up'));
    case 'Curved Down Arrow':
      return one(mirrorPath(curvedArrow(p, 'left'), p.w, p.h, true, false));
    case 'Striped Right Arrow':
      return one(
        `${p.rect(0, 0.25, 0.04, 0.75)}${p.rect(0.08, 0.25, 0.14, 0.75)}${p.poly([
          [0.18, 0.25],
          [0.62, 0.25],
          [0.62, 0],
          [1, 0.5],
          [0.62, 1],
          [0.62, 0.75],
          [0.18, 0.75],
        ])}`,
      );
    case 'Notched Right Arrow':
      return one(
        p.poly([
          [0, 0.25],
          [0.62, 0.25],
          [0.62, 0],
          [1, 0.5],
          [0.62, 1],
          [0.62, 0.75],
          [0, 0.75],
          [0.12, 0.5],
        ]),
      );
    case 'Chevron':
      return one(
        p.poly([
          [0, 0],
          [0.7, 0],
          [1, 0.5],
          [0.7, 1],
          [0, 1],
          [0.3, 0.5],
        ]),
      );
    case 'Right Arrow Callout':
      return one(
        p.poly([
          [0, 0],
          [0.6, 0],
          [0.6, 0.35],
          [0.78, 0.35],
          [0.78, 0.2],
          [1, 0.5],
          [0.78, 0.8],
          [0.78, 0.65],
          [0.6, 0.65],
          [0.6, 1],
          [0, 1],
        ]),
      );
    case 'Left Arrow Callout':
      return one(
        p.poly(
          turned(
            [
              [0, 0],
              [0.6, 0],
              [0.6, 0.35],
              [0.78, 0.35],
              [0.78, 0.2],
              [1, 0.5],
              [0.78, 0.8],
              [0.78, 0.65],
              [0.6, 0.65],
              [0.6, 1],
              [0, 1],
            ],
            'left',
          ),
        ),
      );
    case 'Down Arrow Callout':
    case 'Up Arrow Callout':
      return one(
        p.poly(
          turned(
            [
              [0, 0],
              [0.6, 0],
              [0.6, 0.35],
              [0.78, 0.35],
              [0.78, 0.2],
              [1, 0.5],
              [0.78, 0.8],
              [0.78, 0.65],
              [0.6, 0.65],
              [0.6, 1],
              [0, 1],
            ],
            name === 'Down Arrow Callout' ? 'down' : 'up',
          ),
        ),
      );
    case 'Left-Right Arrow Callout':
      return one(
        p.poly([
          [0, 0.5],
          [0.15, 0.2],
          [0.15, 0.35],
          [0.25, 0.35],
          [0.25, 0],
          [0.75, 0],
          [0.75, 0.35],
          [0.85, 0.35],
          [0.85, 0.2],
          [1, 0.5],
          [0.85, 0.8],
          [0.85, 0.65],
          [0.75, 0.65],
          [0.75, 1],
          [0.25, 1],
          [0.25, 0.65],
          [0.15, 0.65],
          [0.15, 0.8],
        ]),
      );
    case 'Quad Arrow Callout':
      return one(
        p.poly([
          [0, 0.5],
          [0.12, 0.38],
          [0.12, 0.45],
          [0.25, 0.45],
          [0.25, 0.25],
          [0.45, 0.25],
          [0.45, 0.12],
          [0.38, 0.12],
          [0.5, 0],
          [0.62, 0.12],
          [0.55, 0.12],
          [0.55, 0.25],
          [0.75, 0.25],
          [0.75, 0.45],
          [0.88, 0.45],
          [0.88, 0.38],
          [1, 0.5],
          [0.88, 0.62],
          [0.88, 0.55],
          [0.75, 0.55],
          [0.75, 0.75],
          [0.55, 0.75],
          [0.55, 0.88],
          [0.62, 0.88],
          [0.5, 1],
          [0.38, 0.88],
          [0.45, 0.88],
          [0.45, 0.75],
          [0.25, 0.75],
          [0.25, 0.55],
          [0.12, 0.55],
          [0.12, 0.62],
        ]),
      );
    case 'Circular Arrow': {
      const a = p.on(180, 0.42, 0.42);
      const b = p.on(-20, 0.42, 0.42);
      const c = p.on(-20, 0.28, 0.28);
      const d = p.on(180, 0.28, 0.28);
      const tip = p.on(10, 0.35, 0.35);
      return one(
        `M${f(a[0])} ${f(a[1])}A${x(0.42)} ${y(0.42)} 0 0 1 ${f(b[0])} ${f(b[1])}L${f(b[0] + 0.06 * p.w)} ${f(b[1])}L${f(tip[0])} ${f(tip[1])}L${f(c[0] - 0.08 * p.w)} ${f(c[1])}L${f(c[0])} ${f(c[1])}A${x(0.28)} ${y(0.28)} 0 0 0 ${f(d[0])} ${f(d[1])}Z`,
      );
    }
    // Equation shapes
    case 'Minus':
      return one(p.rect(0.12, 0.38, 0.88, 0.62));
    case 'Multiply':
      return one(
        p.poly([
          [0.2, 0.3],
          [0.3, 0.2],
          [0.5, 0.4],
          [0.7, 0.2],
          [0.8, 0.3],
          [0.6, 0.5],
          [0.8, 0.7],
          [0.7, 0.8],
          [0.5, 0.6],
          [0.3, 0.8],
          [0.2, 0.7],
          [0.4, 0.5],
        ]),
      );
    case 'Division':
      return one(
        `${p.rect(0.12, 0.44, 0.88, 0.56)}${p.ellipse(0.5, 0.25, 0.08, 0.08)}${p.ellipse(0.5, 0.75, 0.08, 0.08)}`,
      );
    case 'Equal':
      return one(`${p.rect(0.12, 0.28, 0.88, 0.44)}${p.rect(0.12, 0.56, 0.88, 0.72)}`);
    case 'Not Equal':
      return one(
        `${p.rect(0.12, 0.28, 0.88, 0.44)}${p.rect(0.12, 0.56, 0.88, 0.72)}${p.poly([
          [0.6, 0.12],
          [0.7, 0.16],
          [0.4, 0.88],
          [0.3, 0.84],
        ])}`,
      );
    // Flowchart
    case 'Flowchart: Predefined Process':
      return many(
        fill(p.rect()),
        stroke(
          p.poly(
            [
              [0.12, 0],
              [0.12, 1],
            ],
            false,
          ) +
            p.poly(
              [
                [0.88, 0],
                [0.88, 1],
              ],
              false,
            ),
        ),
      );
    case 'Flowchart: Internal Storage':
      return many(
        fill(p.rect()),
        stroke(
          p.poly(
            [
              [0.2, 0],
              [0.2, 1],
            ],
            false,
          ) +
            p.poly(
              [
                [0, 0.2],
                [1, 0.2],
              ],
              false,
            ),
        ),
      );
    case 'Flowchart: Document':
      return one(document(p));
    case 'Flowchart: Multidocument':
      return many(
        fill(p.rect(0.2, 0, 1, 0.75)),
        fill(p.rect(0.1, 0.08, 0.9, 0.83)),
        fill(document(p, 0, 0.16, 0.8, 1)),
      );
    case 'Flowchart: Terminator': {
      const r = Math.min(0.5, p.h / 2 / p.ss);
      return one(p.corners(r, r, r, r));
    }
    case 'Flowchart: Manual Input':
      return one(
        p.poly([
          [0, 0.2],
          [1, 0],
          [1, 1],
          [0, 1],
        ]),
      );
    case 'Flowchart: Off-page Connector':
      return one(
        p.poly([
          [0, 0],
          [1, 0],
          [1, 0.8],
          [0.5, 1],
          [0, 0.8],
        ]),
      );
    case 'Flowchart: Card':
      return one(
        p.poly([
          [0.2, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0.2],
        ]),
      );
    case 'Flowchart: Punched Tape':
      return one(wave(p, 0.1, 0.9));
    case 'Flowchart: Summing Junction': {
      const a = p.on(-135);
      const b = p.on(45);
      const c = p.on(-45);
      const d = p.on(135);
      return many(fill(p.ellipse()), stroke(p.abs([a, b], false) + p.abs([c, d], false)));
    }
    case 'Flowchart: Or':
      return many(
        fill(p.ellipse()),
        stroke(
          p.poly(
            [
              [0.5, 0],
              [0.5, 1],
            ],
            false,
          ) +
            p.poly(
              [
                [0, 0.5],
                [1, 0.5],
              ],
              false,
            ),
        ),
      );
    case 'Flowchart: Collate':
      return one(
        p.poly([
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]),
      );
    case 'Flowchart: Sort':
      return many(
        fill(
          p.poly([
            [0.5, 0],
            [1, 0.5],
            [0.5, 1],
            [0, 0.5],
          ]),
        ),
        stroke(
          p.poly(
            [
              [0, 0.5],
              [1, 0.5],
            ],
            false,
          ),
        ),
      );
    case 'Flowchart: Stored Data':
      return one(
        `M${x(0.15)} 0L${x(1)} 0A${x(0.15)} ${y(0.5)} 0 0 0 ${x(1)} ${y(1)}L${x(0.15)} ${y(1)}A${x(0.15)} ${y(0.5)} 0 0 1 ${x(0.15)} 0Z`,
      );
    case 'Flowchart: Delay':
      return one(`M0 0L${x(0.5)} 0A${x(0.5)} ${y(0.5)} 0 0 1 ${x(0.5)} ${y(1)}L0 ${y(1)}Z`);
    case 'Flowchart: Sequential Access Storage':
      return many(
        fill(p.ellipse()),
        stroke(
          p.poly(
            [
              [0.5, 1],
              [1, 1],
            ],
            false,
          ),
        ),
      );
    case 'Flowchart: Display':
      return one(
        `M0 ${y(0.5)}L${x(0.17)} 0L${x(0.83)} 0A${x(0.17)} ${y(0.5)} 0 0 1 ${x(0.83)} ${y(1)}L${x(0.17)} ${y(1)}Z`,
      );
    // Stars and banners
    case 'Explosion 1':
      return one(
        explosion(p, [
          [0.5, 0.18],
          [0.62, 0],
          [0.65, 0.2],
          [0.85, 0.1],
          [0.78, 0.3],
          [1, 0.35],
          [0.83, 0.48],
          [0.98, 0.65],
          [0.75, 0.66],
          [0.8, 0.92],
          [0.6, 0.76],
          [0.52, 1],
          [0.43, 0.78],
          [0.25, 0.92],
          [0.27, 0.7],
          [0, 0.72],
          [0.15, 0.55],
          [0, 0.4],
          [0.22, 0.35],
          [0.12, 0.12],
          [0.36, 0.25],
        ]),
      );
    case 'Explosion 2':
      return one(
        explosion(p, [
          [0.55, 0.15],
          [0.72, 0],
          [0.73, 0.18],
          [1, 0.12],
          [0.86, 0.33],
          [0.95, 0.42],
          [0.85, 0.55],
          [0.97, 0.75],
          [0.75, 0.72],
          [0.72, 0.95],
          [0.57, 0.78],
          [0.45, 1],
          [0.38, 0.8],
          [0.2, 0.9],
          [0.22, 0.68],
          [0, 0.66],
          [0.15, 0.5],
          [0.02, 0.32],
          [0.25, 0.3],
          [0.2, 0.05],
          [0.42, 0.22],
        ]),
      );
    case '4 Point Star':
      return one(p.star(4, 0.38));
    case 'Star':
      return one(p.star(5, 0.38));
    case '6 Point Star':
      return one(p.star(6, 0.58));
    case '7 Point Star':
      return one(p.star(7, 0.6));
    case '8 Point Star':
      return one(p.star(8, 0.7));
    case '10 Point Star':
      return one(p.star(10, 0.75));
    case '12 Point Star':
      return one(p.star(12, 0.75));
    case '16 Point Star':
      return one(p.star(16, 0.8));
    case '24 Point Star':
      return one(p.star(24, 0.8));
    case '32 Point Star':
      return one(p.star(32, 0.85));
    case 'Up Ribbon':
    case 'Curved Up Ribbon':
      return many(...ribbon(p, true));
    case 'Down Ribbon':
    case 'Curved Down Ribbon':
      return many(...ribbon(p, false));
    case 'Vertical Scroll':
      return many(...scroll(p, true));
    case 'Horizontal Scroll':
      return many(...scroll(p, false));
    case 'Wave':
      return one(wave(p, 0.15, 0.85));
    case 'Double Wave':
      return one(wave(p, 0.12, 0.88, true));
    // Callouts
    case 'Rectangular Callout':
      return {
        parts: callout(p, '', [
          [0, 0],
          [1, 0],
          [1, 0.7],
          [0.58, 0.7],
          [0.2, 1],
          [0.34, 0.7],
          [0, 0.7],
        ]),
      };
    case 'Rounded Rectangular Callout':
      return {
        parts: [
          fill(
            `${p.corners(0.1, 0.1, 0.1, 0.1, 0, 0, 1, 0.7)}`.replace(
              /Z$/,
              `M${x(0.34)} ${y(0.69)}L${x(0.2)} ${y(1)}L${x(0.58)} ${y(0.69)}Z`,
            ),
          ),
        ],
      };
    case 'Oval Callout':
      return {
        parts: [
          fill(
            `${p.ellipse(0.5, 0.4, 0.5, 0.4)}M${x(0.28)} ${y(0.7)}L${x(0.15)} ${y(1)}L${x(0.45)} ${y(0.78)}Z`,
          ),
        ],
      };
    case 'Cloud Callout':
      return {
        parts: [
          fill(cloud(new Pen(p.w, p.h * 0.8))),
          fill(p.ellipse(0.22, 0.86, 0.05, 0.04)),
          fill(p.ellipse(0.12, 0.96, 0.03, 0.025)),
        ],
      };
    default: {
      const line = /^Line Callout ([123])(?: \((.*)\))?$/.exec(name);
      if (line !== null) {
        const n = Number(line[1]) as 1 | 2 | 3;
        const kind = line[2] ?? '';
        return { parts: lineCallout(p, n, !kind.startsWith('No Border'), kind.includes('Accent')) };
      }
      return one(p.rect());
    }
  }
}

/** Whether a shape is a line or connector: drawn from one point to another, no fill. */
export function isLine(name: string) {
  return /^(?:Line|Arrow|Double Arrow|(?:Elbow|Curved) .*Connector)$/.test(name);
}

/**
 * The gallery's first section, "Shapes": Excel's most used, before the full catalog (the
 * Shapes gallery, spec/reference/excel/61).
 */
export const COMMON_SHAPES = [
  'Text Box',
  'Rectangle',
  'Rounded Rectangle',
  'Oval',
  'Rectangular Callout',
  'Star',
  'Isosceles Triangle',
  'Can',
  'Cube',
  'Line',
  'Arrow',
  'Double Arrow',
  'Right Arrow',
  'Down Arrow',
  'Left Arrow',
  'Up Arrow',
  'Up-Down Arrow',
  'Left-Right Arrow',
];
