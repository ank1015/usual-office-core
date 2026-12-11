// Picture effects as PowerPoint draws them (SLIDES-RENDER-003, SLIDES-SHAPE-011): Picture
// Corrections, soft edges and a top bevel on pictures, and compound and bevelled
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
  return Boolean(item.corrections || fx?.softEdge || fx?.bevel);
}

/** The light and shade of a bevel across a box. */
function bevelPaint(ctx: Ctx, box: Box): CanvasGradient {
  const g = ctx.createLinearGradient(box.x, box.y, box.x + box.w, box.y + box.h);
  g.addColorStop(0, 'rgb(255 255 255 / 55%)');
  g.addColorStop(0.5, 'rgb(255 255 255 / 0%)');
  g.addColorStop(1, 'rgb(0 0 0 / 45%)');
  return g;
}

/** `#rrggbbaa` as numbers. */
function rgba(color: string): [number, number, number, number] {
  const n = (i: number) => Number.parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
  return [n(0), n(1), n(2), color.length > 7 ? n(3) : 255];
}

/** Picture Corrections and Color, pixel by pixel, in PowerPoint's order: the colour change,
 * then saturation, grayscale, duotone or black and white, then contrast and brightness. */
function correct(o: Ctx, w: number, h: number, c: NonNullable<Image['corrections']>) {
  const data = o.getImageData(0, 0, w, h);
  const px = data.data;
  const from = c.colorChange && rgba(c.colorChange[0]);
  const to = c.colorChange && rgba(c.colorChange[1]);
  const duo = c.duotone?.map(rgba);
  const k = c.contrast >= 0 ? 1 / Math.max(0.05, 1 - c.contrast) : 1 + c.contrast;
  const add = c.brightness * 255;
  for (let i = 0; i < px.length; i += 4) {
    let r = px[i] ?? 0;
    let g = px[i + 1] ?? 0;
    let b = px[i + 2] ?? 0;
    let a = px[i + 3] ?? 0;
    if (from && to && Math.abs(r - from[0]) + Math.abs(g - from[1]) + Math.abs(b - from[2]) < 24) {
      [r, g, b] = to;
      a = (a * to[3]) / 255;
    }
    let l = 0.299 * r + 0.587 * g + 0.114 * b;
    if (c.saturation !== 1) {
      r = l + (r - l) * c.saturation;
      g = l + (g - l) * c.saturation;
      b = l + (b - l) * c.saturation;
    }
    if (c.grayscale) r = g = b = l;
    if (duo?.[0] && duo[1]) {
      const t = l / 255;
      r = duo[0][0] + (duo[1][0] - duo[0][0]) * t;
      g = duo[0][1] + (duo[1][1] - duo[0][1]) * t;
      b = duo[0][2] + (duo[1][2] - duo[0][2]) * t;
    }
    if (c.biLevel !== undefined) {
      // Rec. 709's weights, as PowerPoint's split of the corpus's greens shows.
      l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = g = b = l >= c.biLevel * 255 ? 255 : 0;
    }
    px[i] = (r - 128) * k + 128 + add;
    px[i + 1] = (g - 128) * k + 128 + add;
    px[i + 2] = (b - 128) * k + 128 + add;
    px[i + 3] = a;
  }
  o.putImageData(data, 0, 0);
}

// Shared by every editor on the page: kept by the decoded picture, which is content.
const looks = new WeakMap<object, Map<string, OffscreenCanvas | HTMLCanvasElement>>();

/** The picture as it shows, clipped, corrected, bevelled and with soft edges, in a canvas of
 * its own at the device's resolution; kept for the next paint of the same picture. */
export function pictureLook(
  ctx: Ctx,
  item: Image,
  source: CanvasImageSource,
  from: [number, number, number, number],
  clip: Path2D | undefined,
  scale: number,
): OffscreenCanvas | HTMLCanvasElement {
  const t = ctx.getTransform();
  const k = Math.max(0.25, Math.min(8, Math.hypot(t.a, t.b) || scale));
  const { width: w, height: h } = item;
  const key = JSON.stringify([k, w, h, from, item.clip, item.corrections, item.effects]);
  let kept = looks.get(source as object);
  if (!kept) {
    kept = new Map();
    looks.set(source as object, kept);
  }
  const known = kept.get(key);
  if (known) return known;
  const out = canvas(w * k, h * k);
  const o = context(out);
  o.scale(k, k);
  if (clip) o.clip(clip);
  o.drawImage(source, ...from, 0, 0, w, h);
  const c = item.corrections;
  if (c) correct(o, out.width, out.height, c);
  o.globalCompositeOperation = 'source-atop';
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
  if (kept.size > 8) kept.clear();
  kept.set(key, out);
  return out;
}

function rect(w: number, h: number): Path2D {
  const p = new Path2D();
  p.rect(0, 0, w, h);
  return p;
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
