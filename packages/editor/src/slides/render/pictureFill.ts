// A picture fill as PowerPoint draws it (SLIDES-RENDER-003): the picture cropped by its
// source rectangle, then stretched into the box less its fill-rectangle insets, or tiled at its
// scale from its alignment point, every other tile mirrored by its flip.
import type { Paint } from '@usual-office/core/slides';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };
type ImagePaint = Extract<Paint, { type: 'image' }>;

function size(source: CanvasImageSource): { w: number; h: number } | undefined {
  if ('naturalWidth' in source) return { w: source.naturalWidth, h: source.naturalHeight };
  if ('width' in source && typeof source.width === 'number')
    return { w: source.width, h: (source as { height: number }).height };
  return undefined;
}

function canvas(w: number, h: number): OffscreenCanvas | HTMLCanvasElement {
  const width = Math.max(1, Math.round(w));
  const height = Math.max(1, Math.round(h));
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

// Shared by every editor on the page: kept by the decoded picture, which is content.
const tiles = new WeakMap<object, Map<string, OffscreenCanvas | HTMLCanvasElement>>();

/** The cropped picture, mirrored into a 2 × 2 block when the tiles flip. */
function piece(
  source: CanvasImageSource,
  crop: [number, number, number, number],
  flip: string,
): { image: CanvasImageSource; w: number; h: number } | undefined {
  const s = size(source);
  if (!s) return undefined;
  const [l, t, r, b] = crop;
  const w = s.w * (1 - l - r);
  const h = s.h * (1 - t - b);
  if (w <= 0 || h <= 0) return undefined;
  const plain = !l && !t && !r && !b && flip === 'none';
  if (plain) return { image: source, w, h };
  const key = `${crop.join(',')} ${flip}`;
  let known = tiles.get(source as object);
  if (!known) {
    known = new Map();
    tiles.set(source as object, known);
  }
  const fx = flip.includes('x') ? 2 : 1;
  const fy = flip.includes('y') ? 2 : 1;
  let out = known.get(key);
  if (!out) {
    out = canvas(w * fx, h * fy);
    const c = out.getContext('2d') as Ctx;
    for (let i = 0; i < fx; i++)
      for (let j = 0; j < fy; j++) {
        c.setTransform(i ? -1 : 1, 0, 0, j ? -1 : 1, i ? 2 * w : 0, j ? 2 * h : 0);
        c.drawImage(source, s.w * l, s.h * t, w, h, 0, 0, w, h);
      }
    known.set(key, out);
  }
  return { image: out, w: w * fx, h: h * fy };
}

/** The canvas pattern for a picture fill over a box, or nothing while the picture loads. */
export function pictureFill(
  ctx: Ctx,
  paint: ImagePaint,
  box: Box,
  source: CanvasImageSource | undefined,
): CanvasPattern | undefined {
  if (!source) return undefined;
  const tiling = paint.tile ? paint.tiling : undefined;
  const p = piece(source, paint.crop as [number, number, number, number], tiling?.flip ?? 'none');
  if (!p) return undefined;
  const pattern = ctx.createPattern(
    p.image as CanvasImageSource,
    paint.tile ? 'repeat' : 'no-repeat',
  );
  if (!pattern) return undefined;
  if (paint.tile) {
    const t = tiling ?? { sx: 1, sy: 1, tx: 0, ty: 0, flip: 'none', align: 'tl' };
    // A picture's own pixels at 96 dpi are slide px.
    const w = p.w * t.sx;
    const h = p.h * t.sy;
    const a = t.align;
    const ax = a.endsWith('l') ? box.x : a.endsWith('r') ? box.x + box.w : box.x + box.w / 2;
    const ay = a.startsWith('t') ? box.y : a.startsWith('b') ? box.y + box.h : box.y + box.h / 2;
    // The tile whose `align` corner is at the box's `align` point.
    const ox = a.endsWith('l') ? 0 : a.endsWith('r') ? -w : -w / 2;
    const oy = a.startsWith('t') ? 0 : a.startsWith('b') ? -h : -h / 2;
    pattern.setTransform(new DOMMatrix([w / p.w, 0, 0, h / p.h, ax + ox + t.tx, ay + oy + t.ty]));
    return pattern;
  }
  const [l, t, r, b] = paint.stretch ?? [0, 0, 0, 0];
  const x = box.x + box.w * l;
  const y = box.y + box.h * t;
  const w = box.w * (1 - l - r);
  const h = box.h * (1 - t - b);
  pattern.setTransform(new DOMMatrix([w / p.w, 0, 0, h / p.h, x, y]));
  return pattern;
}
