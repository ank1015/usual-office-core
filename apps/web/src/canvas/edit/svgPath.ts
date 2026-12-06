// SVG path data (CANVAS-EDIT-035): every command of `d`, absolute and relative, read into
// absolute line and cubic subpaths; shapes and `transform` lists too; and written back.

export interface Point {
  x: number;
  y: number;
}

export type Segment = { kind: 'L'; to: Point } | { kind: 'C'; c1: Point; c2: Point; to: Point };

export interface Subpath {
  start: Point;
  segments: Segment[];
  closed: boolean;
}

/** `[a, b, c, d, e, f]`, as `matrix()` and DOMMatrix name them. */
export type Matrix = [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

// ---------------------------------------------------------------------------------------------
// Reading `d`

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;

class Scanner {
  at = 0;
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
  skip(): void {
    while (this.at < this.text.length && /[\s,]/.test(this.text[this.at] ?? '')) this.at++;
  }
  done(): boolean {
    this.skip();
    return this.at >= this.text.length;
  }
  command(): string | null {
    this.skip();
    const c = this.text[this.at] ?? '';
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) {
      this.at++;
      return c;
    }
    return null;
  }
  number(): number | null {
    this.skip();
    const m = NUMBER.exec(this.text.slice(this.at));
    if (!m) return null;
    this.at += m[0].length;
    return Number.parseFloat(m[0]);
  }
  /** An arc flag: one `0` or `1`, which may touch what follows (`a1 1 0 00 1 1`). */
  flag(): number | null {
    this.skip();
    const c = this.text[this.at];
    if (c !== '0' && c !== '1') return null;
    this.at++;
    return c === '1' ? 1 : 0;
  }
  /** Whether a number follows (an implicit repeat of the command). */
  numberNext(): boolean {
    this.skip();
    return NUMBER.test(this.text.slice(this.at));
  }
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function angle(ux: number, uy: number, vx: number, vy: number): number {
  return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
}

/** A quadratic raised to a cubic. */
function quadToCubic(from: Point, q: Point, to: Point): Segment {
  return { kind: 'C', c1: lerp(from, q, 2 / 3), c2: lerp(to, q, 2 / 3), to };
}

/** An arc as cubics of at most 90° each (SVG 1.1 F.6.5 and F.6.6). */
export function arcToCubics(
  from: Point,
  rxIn: number,
  ryIn: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  to: Point,
): Segment[] {
  if (from.x === to.x && from.y === to.y) return [];
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return [{ kind: 'L', to }];
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (from.x - to.x) / 2;
  const dy = (from.y - to.y) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cx1 = (k * rx * y1) / ry;
  const cy1 = (-k * ry * x1) / rx;
  const cx = cos * cx1 - sin * cy1 + (from.x + to.x) / 2;
  const cy = sin * cx1 + cos * cy1 + (from.y + to.y) / 2;
  const theta = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  let delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  else if (sweep && delta < 0) delta += 2 * Math.PI;
  const parts = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / parts;
  const t = (4 / 3) * Math.tan(step / 4);
  const point = (a: number): Point => ({
    x: cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin,
    y: cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos,
  });
  const tangent = (a: number): Point => ({
    x: -rx * Math.sin(a) * cos - ry * Math.cos(a) * sin,
    y: -rx * Math.sin(a) * sin + ry * Math.cos(a) * cos,
  });
  const out: Segment[] = [];
  for (let i = 0; i < parts; i++) {
    const a0 = theta + i * step;
    const a1 = a0 + step;
    const p0 = point(a0);
    const p1 = i === parts - 1 ? to : point(a1);
    const d0 = tangent(a0);
    const d1 = tangent(a1);
    out.push({
      kind: 'C',
      c1: { x: p0.x + t * d0.x, y: p0.y + t * d0.y },
      c2: { x: p1.x - t * d1.x, y: p1.y - t * d1.y },
      to: p1,
    });
  }
  return out;
}

/** Reads `d` into absolute subpaths of lines and cubics. Stops at the first error, as SVG does. */
export function parsePath(d: string): Subpath[] {
  const s = new Scanner(d);
  const out: Subpath[] = [];
  let current: Subpath | null = null;
  let point: Point = { x: 0, y: 0 };
  let start: Point = { x: 0, y: 0 };
  let lastCubic: Point | null = null;
  let lastQuad: Point | null = null;
  let command: string | null = null;
  const push = (segment: Segment) => {
    if (!current) {
      current = { start: point, segments: [], closed: false };
      out.push(current);
    }
    current.segments.push(segment);
    point = segment.to;
  };
  while (!s.done()) {
    const next = s.command();
    if (next) command = next;
    else if (!command || !s.numberNext()) break;
    else if (command === 'M') command = 'L';
    else if (command === 'm') command = 'l';
    if (!command) break;
    const rel = command === command.toLowerCase();
    const upper = command.toUpperCase();
    const ox = rel ? point.x : 0;
    const oy = rel ? point.y : 0;
    const read = (n: number): number[] | null => {
      const v: number[] = [];
      for (let i = 0; i < n; i++) {
        const x = s.number();
        if (x === null) return null;
        v.push(x);
      }
      return v;
    };
    let cubic: Point | null = null;
    let quad: Point | null = null;
    if (upper === 'Z') {
      if (current) {
        (current as Subpath).closed = true;
        point = start;
        current = null;
      }
      command = null;
      lastCubic = null;
      lastQuad = null;
      continue;
    }
    if (upper === 'M') {
      const v = read(2);
      if (!v) break;
      point = { x: ox + (v[0] ?? 0), y: oy + (v[1] ?? 0) };
      start = point;
      current = { start: point, segments: [], closed: false };
      out.push(current);
    } else if (upper === 'L') {
      const v = read(2);
      if (!v) break;
      push({ kind: 'L', to: { x: ox + (v[0] ?? 0), y: oy + (v[1] ?? 0) } });
    } else if (upper === 'H') {
      const v = read(1);
      if (!v) break;
      push({ kind: 'L', to: { x: ox + (v[0] ?? 0), y: point.y } });
    } else if (upper === 'V') {
      const v = read(1);
      if (!v) break;
      push({ kind: 'L', to: { x: point.x, y: oy + (v[0] ?? 0) } });
    } else if (upper === 'C' || upper === 'S') {
      const v = read(upper === 'C' ? 6 : 4);
      if (!v) break;
      const n = (i: number) => v[i] ?? 0;
      const c1 =
        upper === 'C'
          ? { x: ox + n(0), y: oy + n(1) }
          : lastCubic
            ? { x: 2 * point.x - lastCubic.x, y: 2 * point.y - lastCubic.y }
            : point;
      const k = upper === 'C' ? 2 : 0;
      const c2 = { x: ox + n(k), y: oy + n(k + 1) };
      const to = { x: ox + n(k + 2), y: oy + n(k + 3) };
      push({ kind: 'C', c1, c2, to });
      cubic = c2;
    } else if (upper === 'Q' || upper === 'T') {
      const v = read(upper === 'Q' ? 4 : 2);
      if (!v) break;
      const n = (i: number) => v[i] ?? 0;
      const q: Point =
        upper === 'Q'
          ? { x: ox + n(0), y: oy + n(1) }
          : lastQuad
            ? { x: 2 * point.x - lastQuad.x, y: 2 * point.y - lastQuad.y }
            : point;
      const k = upper === 'Q' ? 2 : 0;
      const to = { x: ox + n(k), y: oy + n(k + 1) };
      push(quadToCubic(point, q, to));
      quad = q;
    } else if (upper === 'A') {
      const rx = s.number();
      const ry = s.number();
      const rot = s.number();
      const large = s.flag();
      const sweep = s.flag();
      const x = s.number();
      const y = s.number();
      if (
        rx === null ||
        ry === null ||
        rot === null ||
        large === null ||
        sweep === null ||
        x === null ||
        y === null
      )
        break;
      const to = { x: ox + x, y: oy + y };
      const segments = arcToCubics(point, rx, ry, rot, large === 1, sweep === 1, to);
      for (const segment of segments) push(segment);
      if (segments.length === 0) point = to;
    }
    lastCubic = cubic;
    lastQuad = quad;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Writing

/** At most 3 decimals, no trailing zeros, no `-0`. */
export function formatNumber(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  if (r === 0) return '0';
  return String(r);
}

function pt(p: Point): string {
  return `${formatNumber(p.x)} ${formatNumber(p.y)}`;
}

export function writePath(subpaths: readonly Subpath[]): string {
  const parts: string[] = [];
  for (const sub of subpaths) {
    parts.push(`M${pt(sub.start)}`);
    for (const seg of sub.segments) {
      parts.push(
        seg.kind === 'L' ? `L${pt(seg.to)}` : `C${pt(seg.c1)} ${pt(seg.c2)} ${pt(seg.to)}`,
      );
    }
    if (sub.closed) parts.push('Z');
  }
  return parts.join('');
}

// ---------------------------------------------------------------------------------------------
// Matrices and transforms

export function multiply(m: Matrix, n: Matrix): Matrix {
  const [a, b, c, d, e, f] = m;
  const [a2, b2, c2, d2, e2, f2] = n;
  return [
    a * a2 + c * b2,
    b * a2 + d * b2,
    a * c2 + c * d2,
    b * c2 + d * d2,
    a * e2 + c * f2 + e,
    b * e2 + d * f2 + f,
  ];
}

export function invert(m: Matrix): Matrix | null {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function transformSubpaths(subpaths: readonly Subpath[], m: Matrix): Subpath[] {
  const t = (p: Point) => applyMatrix(m, p);
  return subpaths.map((sub) => ({
    start: t(sub.start),
    closed: sub.closed,
    segments: sub.segments.map((seg) =>
      seg.kind === 'L'
        ? { kind: 'L', to: t(seg.to) }
        : { kind: 'C', c1: t(seg.c1), c2: t(seg.c2), to: t(seg.to) },
    ),
  }));
}

/** A length with CSS units, `%` of `basis`. */
export function lengthOf(value: string, basis = 0): number {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(value);
  if (!m) return 0;
  const n = Number.parseFloat(m[1] ?? '0');
  switch ((m[2] ?? '').toLowerCase()) {
    case '%':
      return (n * basis) / 100;
    case 'in':
      return n * 96;
    case 'cm':
      return (n * 96) / 2.54;
    case 'mm':
      return (n * 96) / 25.4;
    case 'pt':
      return (n * 4) / 3;
    case 'pc':
      return n * 16;
    case 'em':
    case 'rem':
      return n * 16;
    case 'deg':
    case '':
    case 'px':
      return n;
    case 'rad':
      return (n * 180) / Math.PI;
    case 'turn':
      return n * 360;
    case 'grad':
      return n * 0.9;
    default:
      return n;
  }
}

/** A `transform` list (SVG or CSS syntax) as one matrix. */
export function parseTransform(
  list: string,
  box: { width: number; height: number } = { width: 0, height: 0 },
): Matrix {
  let m: Matrix = IDENTITY;
  const re =
    /(matrix|translate|translateX|translateY|scale|scaleX|scaleY|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (const call of list.matchAll(re)) {
    const name = call[1] ?? '';
    const args = (call[2] ?? '').split(/[\s,]+/).filter(Boolean);
    const len = (i: number, basis: number) => lengthOf(args[i] ?? '0', basis);
    const num = (i: number, fallback: number) =>
      args[i] === undefined ? fallback : lengthOf(args[i] ?? '', 0);
    let next: Matrix = IDENTITY;
    switch (name) {
      case 'matrix':
        next = [num(0, 1), num(1, 0), num(2, 0), num(3, 1), num(4, 0), num(5, 0)];
        break;
      case 'translate':
        next = [1, 0, 0, 1, len(0, box.width), args[1] === undefined ? 0 : len(1, box.height)];
        break;
      case 'translateX':
        next = [1, 0, 0, 1, len(0, box.width), 0];
        break;
      case 'translateY':
        next = [1, 0, 0, 1, 0, len(0, box.height)];
        break;
      case 'scale': {
        const sx = num(0, 1);
        next = [sx, 0, 0, num(1, sx), 0, 0];
        break;
      }
      case 'scaleX':
        next = [num(0, 1), 0, 0, 1, 0, 0];
        break;
      case 'scaleY':
        next = [1, 0, 0, num(0, 1), 0, 0];
        break;
      case 'rotate': {
        const a = (num(0, 0) * Math.PI) / 180;
        const r: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
        const cx = num(1, 0);
        const cy = num(2, 0);
        next = cx || cy ? multiply(multiply([1, 0, 0, 1, cx, cy], r), [1, 0, 0, 1, -cx, -cy]) : r;
        break;
      }
      case 'skewX':
        next = [1, 0, Math.tan((num(0, 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        next = [1, Math.tan((num(0, 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = multiply(m, next);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Shapes

const K = 0.5522847498;

function xy(x: number, y: number): Point {
  return { x, y };
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): Subpath[] {
  if (!(rx > 0) || !(ry > 0)) return [];
  return [
    {
      start: xy(cx + rx, cy),
      closed: true,
      segments: [
        {
          kind: 'C',
          c1: xy(cx + rx, cy + K * ry),
          c2: xy(cx + K * rx, cy + ry),
          to: xy(cx, cy + ry),
        },
        {
          kind: 'C',
          c1: xy(cx - K * rx, cy + ry),
          c2: xy(cx - rx, cy + K * ry),
          to: xy(cx - rx, cy),
        },
        {
          kind: 'C',
          c1: xy(cx - rx, cy - K * ry),
          c2: xy(cx - K * rx, cy - ry),
          to: xy(cx, cy - ry),
        },
        {
          kind: 'C',
          c1: xy(cx + K * rx, cy - ry),
          c2: xy(cx + rx, cy - K * ry),
          to: xy(cx + rx, cy),
        },
      ],
    },
  ];
}

function points(list: string): Point[] {
  const n = (list.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g) ?? []).map(Number);
  const out: Point[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i] ?? 0, y: n[i + 1] ?? 0 });
  return out;
}

/** A basic shape as subpaths; lengths take `%` of the viewport box. */
export function shapeSubpaths(
  tag: string,
  attrs: Record<string, string | undefined>,
  box: { width: number; height: number } = { width: 0, height: 0 },
): Subpath[] {
  const diag = Math.hypot(box.width, box.height) / Math.SQRT2;
  const x = (name: string) => lengthOf(attrs[name] ?? '0', box.width);
  const y = (name: string) => lengthOf(attrs[name] ?? '0', box.height);
  switch (tag) {
    case 'path':
      return parsePath(attrs['d'] ?? '');
    case 'rect': {
      const rx0 = x('x');
      const ry0 = y('y');
      const w = x('width');
      const h = y('height');
      if (!(w > 0) || !(h > 0)) return [];
      const hasRx = attrs['rx'] !== undefined && attrs['rx'] !== 'auto';
      const hasRy = attrs['ry'] !== undefined && attrs['ry'] !== 'auto';
      let rx = hasRx ? x('rx') : hasRy ? y('ry') : 0;
      let ry = hasRy ? y('ry') : rx;
      rx = Math.min(Math.max(0, rx), w / 2);
      ry = Math.min(Math.max(0, ry), h / 2);
      if (rx === 0 || ry === 0) {
        return [
          {
            start: xy(rx0, ry0),
            closed: true,
            segments: [
              { kind: 'L', to: xy(rx0 + w, ry0) },
              { kind: 'L', to: xy(rx0 + w, ry0 + h) },
              { kind: 'L', to: xy(rx0, ry0 + h) },
            ],
          },
        ];
      }
      const r = rx0 + w;
      const b = ry0 + h;
      return [
        {
          start: xy(rx0 + rx, ry0),
          closed: true,
          segments: [
            { kind: 'L', to: xy(r - rx, ry0) },
            {
              kind: 'C',
              c1: xy(r - rx + K * rx, ry0),
              c2: xy(r, ry0 + ry - K * ry),
              to: xy(r, ry0 + ry),
            },
            { kind: 'L', to: xy(r, b - ry) },
            {
              kind: 'C',
              c1: xy(r, b - ry + K * ry),
              c2: xy(r - rx + K * rx, b),
              to: xy(r - rx, b),
            },
            { kind: 'L', to: xy(rx0 + rx, b) },
            {
              kind: 'C',
              c1: xy(rx0 + rx - K * rx, b),
              c2: xy(rx0, b - ry + K * ry),
              to: xy(rx0, b - ry),
            },
            { kind: 'L', to: xy(rx0, ry0 + ry) },
            {
              kind: 'C',
              c1: xy(rx0, ry0 + ry - K * ry),
              c2: xy(rx0 + rx - K * rx, ry0),
              to: xy(rx0 + rx, ry0),
            },
          ],
        },
      ];
    }
    case 'circle':
      return ellipsePath(
        x('cx'),
        y('cy'),
        lengthOf(attrs['r'] ?? '0', diag),
        lengthOf(attrs['r'] ?? '0', diag),
      );
    case 'ellipse':
      return ellipsePath(x('cx'), y('cy'), x('rx'), y('ry'));
    case 'line':
      return [
        {
          start: { x: x('x1'), y: y('y1') },
          closed: false,
          segments: [{ kind: 'L', to: { x: x('x2'), y: y('y2') } }],
        },
      ];
    case 'polyline':
    case 'polygon': {
      const list = points(attrs['points'] ?? '');
      const first = list[0];
      if (!first) return [];
      return [
        {
          start: first,
          closed: tag === 'polygon',
          segments: list.slice(1).map((to) => ({ kind: 'L' as const, to })),
        },
      ];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Bounds

function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const ts: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) ts.push(-c / b);
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const r = Math.sqrt(disc);
      ts.push((-b + r) / (2 * a), (-b - r) / (2 * a));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

export function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** The tight box of the drawn geometry (curve extrema, not control points). */
export function pathBounds(
  subpaths: readonly Subpath[],
): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (p: Point) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const sub of subpaths) {
    add(sub.start);
    let from = sub.start;
    for (const seg of sub.segments) {
      add(seg.to);
      if (seg.kind === 'C') {
        for (const t of [
          ...cubicExtrema(from.x, seg.c1.x, seg.c2.x, seg.to.x),
          ...cubicExtrema(from.y, seg.c1.y, seg.c2.y, seg.to.y),
        ])
          add(cubicAt(from, seg.c1, seg.c2, seg.to, t));
      }
      from = seg.to;
    }
  }
  return minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
