// Text warps (SLIDES-TEXT-013): a text item's lines drawn into a layer, then bent along the
// warp's paths as a mesh of triangles, each drawn with the affine transform that takes it there.
// Two paths make a band, the lines' ink stretched between its top and bottom; a band of one
// path takes the lines at their own size, the middle of their em box on it and their x along it.
import type { TextLine, WarpView } from '@usual-office/core/slides';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Pt = [number, number];

/** A polyline measured along its length. */
class Track {
  private readonly pts: readonly Pt[];
  private readonly lengths: number[] = [0];

  constructor(pts: readonly Pt[]) {
    this.pts = pts;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] ?? [0, 0];
      const b = pts[i] ?? [0, 0];
      this.lengths.push((this.lengths[i - 1] ?? 0) + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
  }

  get length(): number {
    return this.lengths[this.lengths.length - 1] ?? 0;
  }

  /** The point and unit direction at a distance along it, past its ends along their lines. */
  at(s: number): { p: Pt; t: Pt } {
    const n = this.pts.length;
    let i = 1;
    while (i < n - 1 && (this.lengths[i] ?? 0) < s) i++;
    const a = this.pts[i - 1] ?? [0, 0];
    const b = this.pts[i] ?? a;
    const s0 = this.lengths[i - 1] ?? 0;
    const len = (this.lengths[i] ?? s0) - s0 || 1;
    const t: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const k = s - s0;
    return { p: [a[0] + t[0] * k, a[1] + t[1] * k], t };
  }
}

/** Draws a text item's lines bent along its warp; `false` when it cannot (no layer). */
export function paintWarped(
  ctx: Ctx,
  warp: WarpView,
  lines: readonly TextLine[],
  paintLine: (c: Ctx, line: TextLine) => void,
): boolean {
  if (typeof OffscreenCanvas === 'undefined') return false;
  const m = ctx.getTransform();
  // Device pixels per unit of the item's space, a little over for smooth bends.
  const k = Math.min(8, Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * 1.25);
  const paths = warp.paths as unknown as Pt[][];
  const pairs = paths.length % 2 === 0;
  const bands = pairs ? paths.length / 2 : paths.length;
  const shown = lines.filter((l) => l.runs.some((r) => r.text.trim() !== ''));
  for (let band = 0; band < bands; band++) {
    const mine = shown.filter(
      (_, i) => Math.min(bands - 1, Math.floor((i * bands) / shown.length)) === band,
    );
    if (mine.length === 0) continue;
    const layer = drawLayer(mine, k, paintLine);
    if (!layer) continue;
    const { canvas, ox, oy, ink } = layer;
    const toLocal = (bx: number, by: number): Pt => [ox + bx / k, oy + by / k];
    const [x0, y0] = toLocal(ink.x0, ink.y0);
    const [x1, y1] = toLocal(ink.x1, ink.y1);
    let map: (x: number, y: number) => Pt;
    if (pairs) {
      const top = new Track(paths[band * 2] ?? []);
      const bottom = new Track(paths[band * 2 + 1] ?? []);
      map = (x, y) => {
        const u = Math.min(1, Math.max(0, (x - x0) / (x1 - x0 || 1)));
        const v = (y - y0) / (y1 - y0 || 1);
        const a = top.at(u * top.length).p;
        const b = bottom.at(u * bottom.length).p;
        return [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v];
      };
    } else {
      const track = new Track(paths[band] ?? []);
      const width = x1 - x0;
      // Where the lines sit in the box says where they sit along the path.
      const left = Math.min(...mine.map((l) => l.x));
      const wide = Math.max(...mine.map((l) => l.x + l.width)) - left;
      const room = warp.width - wide;
      const along = room > 1 ? Math.min(1, Math.max(0, left / room)) : 0.5;
      const start = (track.length - width) * along;
      // The middle of the em box: a quarter of the font size over the baseline.
      const size = Math.max(...mine.flatMap((l) => l.runs.map((r) => r.font.size)));
      const first = mine[0]?.baseline ?? 0;
      const last = mine[mine.length - 1]?.baseline ?? first;
      const middle = (first + last) / 2 - size / 4;
      map = (x, y) => {
        const { p, t } = track.at(start + (x - x0));
        const up = middle - y;
        return [p[0] + t[1] * up, p[1] - t[0] * up];
      };
    }
    mesh(ctx, canvas, ink, k, toLocal, map);
  }
  return true;
}

type Ink = { x0: number; y0: number; x1: number; y1: number };

/** The lines drawn in a layer at `k` device pixels a unit, and where their ink is on it. */
function drawLayer(
  lines: readonly TextLine[],
  k: number,
  paintLine: (c: Ctx, line: TextLine) => void,
): { canvas: OffscreenCanvas; ox: number; oy: number; ink: Ink } | undefined {
  const pad = Math.max(...lines.map((l) => l.height));
  const ox = Math.min(...lines.map((l) => l.x)) - pad;
  const oy = Math.min(...lines.map((l) => l.y)) - pad;
  const w = Math.ceil((Math.max(...lines.map((l) => l.x + l.width)) + pad - ox) * k);
  const h = Math.ceil((Math.max(...lines.map((l) => l.y + l.height)) + pad - oy) * k);
  if (w <= 0 || h <= 0 || w * h > 64e6) return undefined;
  const canvas = new OffscreenCanvas(w, h);
  const c = canvas.getContext('2d');
  if (!c) return undefined;
  c.setTransform(k, 0, 0, k, -ox * k, -oy * k);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  for (const line of lines) paintLine(c, line);
  const px = c.getImageData(0, 0, w, h).data;
  const ink = { x0: w, y0: h, x1: 0, y1: 0 };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if ((px[(y * w + x) * 4 + 3] ?? 0) > 8) {
        if (x < ink.x0) ink.x0 = x;
        if (x + 1 > ink.x1) ink.x1 = x + 1;
        if (y < ink.y0) ink.y0 = y;
        if (y + 1 > ink.y1) ink.y1 = y + 1;
      }
  if (ink.x1 <= ink.x0 || ink.y1 <= ink.y0) return undefined;
  return { canvas, ox, oy, ink };
}

/** The layer's ink drawn through `map`, a grid of triangles each placed by its corners. */
function mesh(
  ctx: Ctx,
  canvas: OffscreenCanvas,
  ink: Ink,
  k: number,
  toLocal: (bx: number, by: number) => Pt,
  map: (x: number, y: number) => Pt,
) {
  const iw = ink.x1 - ink.x0;
  const ih = ink.y1 - ink.y0;
  const nx = Math.min(160, Math.max(8, Math.ceil(iw / (3 * k))));
  const ny = Math.min(24, Math.max(2, Math.ceil(ih / (6 * k))));
  const grid: { b: Pt; d: Pt }[][] = [];
  for (let j = 0; j <= ny; j++) {
    const row: { b: Pt; d: Pt }[] = [];
    for (let i = 0; i <= nx; i++) {
      const b: Pt = [ink.x0 + (iw * i) / nx, ink.y0 + (ih * j) / ny];
      row.push({ b, d: map(...toLocal(b[0], b[1])) });
    }
    grid.push(row);
  }
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = grid[j]?.[i];
      const b = grid[j]?.[i + 1];
      const c = grid[j + 1]?.[i + 1];
      const d = grid[j + 1]?.[i];
      if (!a || !b || !c || !d) continue;
      triangle(ctx, canvas, a, b, c);
      triangle(ctx, canvas, a, c, d);
    }
}

/** One triangle of the layer drawn where its corners go, its edges a little out so that
 * neighbours meet without seams. */
function triangle(
  ctx: Ctx,
  canvas: OffscreenCanvas,
  p: { b: Pt; d: Pt },
  q: { b: Pt; d: Pt },
  r: { b: Pt; d: Pt },
) {
  const [s0, s1, s2] = [p.b, q.b, r.b];
  const [d0, d1, d2] = [p.d, q.d, r.d];
  const sx1 = s1[0] - s0[0];
  const sy1 = s1[1] - s0[1];
  const sx2 = s2[0] - s0[0];
  const sy2 = s2[1] - s0[1];
  const det = sx1 * sy2 - sx2 * sy1;
  if (Math.abs(det) < 1e-9) return;
  const [ex1, ey1, ex2, ey2] = [d1[0] - d0[0], d1[1] - d0[1], d2[0] - d0[0], d2[1] - d0[1]];
  const a = (ex1 * sy2 - ex2 * sy1) / det;
  const b = (ey1 * sy2 - ey2 * sy1) / det;
  const c = (ex2 * sx1 - ex1 * sx2) / det;
  const d = (ey2 * sx1 - ey1 * sx2) / det;
  const e = d0[0] - a * s0[0] - c * s0[1];
  const f = d0[1] - b * s0[0] - d * s0[1];
  const cx = (d0[0] + d1[0] + d2[0]) / 3;
  const cy = (d0[1] + d1[1] + d2[1]) / 3;
  const m = ctx.getTransform();
  // Half a device pixel out from the middle, in the item's units.
  const grow = 0.5 / Math.sqrt(Math.abs(m.a * m.d - m.b * m.c) || 1);
  const out = (pt: Pt): Pt => {
    const dx = pt[0] - cx;
    const dy = pt[1] - cy;
    const len = Math.hypot(dx, dy) || 1;
    return [pt[0] + (dx / len) * grow, pt[1] + (dy / len) * grow];
  };
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(...out(d0));
  ctx.lineTo(...out(d1));
  ctx.lineTo(...out(d2));
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(canvas, 0, 0);
  ctx.restore();
}
