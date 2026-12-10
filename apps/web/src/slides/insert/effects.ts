// Picture effects as PowerPoint draws them (SLIDES-RENDER-003, SLIDES-SHAPE-011): Picture
// Corrections, soft edges, a reflection and a top bevel on pictures, and compound and bevelled
// outlines. The painter calls these; the 3D turn is already in the item's transform.
import type { Item, Stroke } from '@usual-office/core/slides';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Image = Extract<Item, { type: 'image' }>;
type Box = { x: number; y: number; w: number; h: number };

function canvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  const width = Math.max(1, Math.ceil(w));
  const height = Math.max(1, Math.ceil(h));
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function context(c: OffscreenCanvas | HTMLCanvasElement): Ctx {
  return c.getContext('2d') as Ctx;
}

/** Whether the picture needs more than a plain draw. */
export function drawnApart(item: Image): boolean {
  const fx = item.effects;
  return Boolean(item.corrections || fx?.softEdge || fx?.reflection || fx?.bevel);
}

/** The light and shade of a bevel across a box. */
function bevelPaint(ctx: Ctx, box: Box): CanvasGradient {
  const g = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
  g.addColorStop(0, 'rgb(255 255 255 / 55%)');
  g.addColorStop(0.5, 'rgb(255 255 255 / 0%)');
  g.addColorStop(1, 'rgb(0 0 0 / 45%)');
  return g;
}

/** The picture as it shows, clipped and corrected, in a canvas `k` device px per px. */
function look(
  item: Image,
  source: CanvasImageSource,
  from: [number, number, number, number],
  clip: Path2D | undefined,
  k: number,
) {
  const { width: w, height: h } = item;
  const out = canvas(w * k, h * k);
  const o = context(out);
  o.scale(k, k);
  if (clip) o.clip(clip);
  const c = item.corrections;
  if (c) {
    const contrast = c.contrast >= 0 ? 1 / (1 - c.contrast * 0.95) : 1 + c.contrast;
    o.filter = `contrast(${contrast}) saturate(${c.saturation})`;
  }
  o.drawImage(source, ...from, 0, 0, w, h);
  o.filter = 'none';
  o.globalCompositeOperation = 'source-atop';
  if (c && c.brightness !== 0) {
    o.fillStyle =
      c.brightness > 0 ? `rgb(255 255 255 / ${c.brightness})` : `rgb(0 0 0 / ${-c.brightness})`;
    o.fillRect(0, 0, w, h);
  }
  const fx = item.effects;
  const shape = clip ?? rect(w, h);
  if (fx?.bevel) {
    o.lineWidth = fx.bevel * 2;
    o.strokeStyle = bevelPaint(o, { x: 0, y: 0, w, h });
    o.stroke(shape);
  }
  if (fx?.softEdge) {
    const r = Math.min(fx.softEdge, w / 2, h / 2);
    const mask = canvas(w * k, h * k);
    const m = context(mask);
    m.filter = `blur(${(r * k) / 2}px)`;
    m.scale(k, k);
    m.translate(r / 2, r / 2);
    m.scale((w - r) / w, (h - r) / h);
    m.fill(shape);
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = 'destination-in';
    o.drawImage(mask, 0, 0);
  }
  return out;
}

function rect(w: number, h: number): Path2D {
  const p = new Path2D();
  p.rect(0, 0, w, h);
  return p;
}

/** Draws the picture with its corrections, bevel, soft edges and reflection, in its own px. */
export function paintPicture(
  ctx: Ctx,
  item: Image,
  source: CanvasImageSource,
  from: [number, number, number, number],
  clip: Path2D | undefined,
  scale: number,
): void {
  const { width: w, height: h } = item;
  const t = ctx.getTransform();
  const k = Math.max(0.25, Math.min(4, Math.hypot(t.a, t.b) || scale));
  const picture = look(item, source, from, clip, k);
  ctx.save();
  if (item.alpha !== undefined) ctx.globalAlpha *= item.alpha;
  const r = item.effects?.reflection;
  if (r && r.size > 0) {
    // Upside down under it, fading from `opacity` to nothing over `size` of it.
    const faded = canvas(w * k, h * k);
    const f = context(faded);
    f.drawImage(picture, 0, 0);
    f.globalCompositeOperation = 'destination-in';
    const g = f.createLinearGradient(0, h * k, 0, h * k * (1 - r.size));
    g.addColorStop(0, `rgb(0 0 0 / ${r.opacity})`);
    g.addColorStop(1, 'rgb(0 0 0 / 0)');
    f.fillStyle = g;
    f.fillRect(0, 0, w * k, h * k);
    ctx.save();
    if (r.blur > 0) ctx.filter = `blur(${(r.blur * k) / 2}px)`;
    ctx.translate(0, 2 * h + r.distance);
    ctx.scale(1, -1);
    ctx.drawImage(faded, 0, 0, w, h);
    ctx.restore();
  }
  ctx.drawImage(picture, 0, 0, w, h);
  ctx.restore();
}

/** The bands of a compound line across its width, as fractions from its inner edge (−½) to its
 * outer edge (½). */
const BANDS: Record<string, [number, number][]> = {
  dbl: [
    [-0.5, -1 / 6],
    [1 / 6, 0.5],
  ],
  thickThin: [
    [-0.5, -0.25],
    [0, 0.5],
  ],
  thinThick: [
    [-0.5, 0],
    [0.25, 0.5],
  ],
  tri: [
    [-0.5, -1 / 3],
    [-1 / 6, 1 / 6],
    [1 / 3, 0.5],
  ],
};

/** Strokes a closed outline in its compound line's bands; false for a single line. */
export function strokeCompound(ctx: Ctx, path: Path2D, d: string, line: Stroke): boolean {
  const bands = BANDS[line.compound];
  if (!bands || !/z\s*$/i.test(d)) return false;
  const t = ctx.getTransform();
  // The whole canvas, for the outline's outside.
  const all = new Path2D();
  all.rect(-1e5, -1e5, 2e5, 2e5);
  all.addPath(path);
  const layer = canvas(ctx.canvas.width, ctx.canvas.height);
  const o = context(layer);
  o.setTransform(t);
  o.strokeStyle = ctx.strokeStyle;
  o.lineJoin = ctx.lineJoin;
  o.lineCap = ctx.lineCap;
  o.setLineDash(ctx.getLineDash());
  const w = line.width;
  // Each side's bands as distances from the middle, outermost first: draw out to the far edge,
  // then take the near part away.
  for (const side of [1, -1]) {
    const parts = bands
      .map(([a, b]) => (side > 0 ? [Math.max(a, 0), b] : [Math.max(-b, 0), -a]) as [number, number])
      .filter(([a, b]) => b > a)
      .toSorted((p, q) => q[1] - p[1]);
    if (!parts.length) continue;
    o.save();
    if (side > 0) o.clip(all, 'evenodd');
    else o.clip(path);
    for (const [near, far] of parts) {
      o.globalCompositeOperation = 'source-over';
      o.lineWidth = far * 2 * w;
      o.stroke(path);
      if (near > 0) {
        o.globalCompositeOperation = 'destination-out';
        o.lineWidth = near * 2 * w;
        o.stroke(path);
      }
    }
    o.restore();
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
  return true;
}

/** A bevelled outline's light and shade over its stroke. */
export function bevelOutline(ctx: Ctx, path: Path2D, width: number, box: Box): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = width;
  ctx.strokeStyle = bevelPaint(ctx, box);
  ctx.stroke(path);
  ctx.restore();
}
