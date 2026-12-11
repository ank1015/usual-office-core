// Shape and text effects as PowerPoint draws them (SLIDES-RENDER-003): outer shadows (with a
// perspective shadow's own scale and skew), glow, inner shadows, soft edges, a top bevel's
// light and shade, and a 3D extrusion's sides drawn flat. Lengths in the list are slide px;
// blurs are given to the canvas in device px. PowerPoint's blur radius is about two standard
// deviations of a Gaussian blur.
import type { EffectsView, GlyphRun } from '@usual-office/core/slides';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };
type Shadow = NonNullable<EffectsView['shadow']>;

/** Device px per slide px under the current transform. */
function deviceScale(ctx: Ctx): number {
  const t = ctx.getTransform();
  return Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) || 1;
}

/** A length in slide px, along the slide's axes, as an offset in the item's own space: a
 * shadow's direction does not turn with its object (rotWithShape="0", PowerPoint's default). */
function slideOffset(ctx: Ctx, dx: number, dy: number, scale: number): [number, number] {
  const t = ctx.getTransform();
  const det = t.a * t.d - t.b * t.c;
  if (!det) return [dx, dy];
  const [x, y] = [dx * scale, dy * scale];
  return [(t.d * x - t.c * y) / det, (-t.b * x + t.a * y) / det];
}

function blur(ctx: Ctx, radius: number): string {
  return radius > 0 ? `blur(${(radius * deviceScale(ctx)) / 2}px)` : 'none';
}

/** Where a perspective shadow is pinned: a point of the box by `tl`, `ctr`, `br` and the like. */
function anchor(align: string, box: Box): [number, number] {
  const x = align.endsWith('l') ? box.x : align.endsWith('r') ? box.x + box.w : box.x + box.w / 2;
  const y = align.startsWith('t')
    ? box.y
    : align.startsWith('b')
      ? box.y + box.h
      : box.y + box.h / 2;
  return [x, y];
}

/** An outer shadow: the object's shape in the shadow's colour, moved, shaped and blurred. */
function outerShadow(ctx: Ctx, s: Shadow, box: Box, scale: number, shape: (color: string) => void) {
  const a = (s.direction * Math.PI) / 180;
  const [dx, dy] = slideOffset(ctx, Math.cos(a) * s.distance, Math.sin(a) * s.distance, scale);
  ctx.save();
  ctx.translate(dx, dy);
  if (s.shape) {
    const { sx, sy, kx, ky, align } = s.shape;
    const [ax, ay] = anchor(align, box);
    const tx = Math.tan((kx * Math.PI) / 180);
    const ty = Math.tan((ky * Math.PI) / 180);
    ctx.translate(ax, ay);
    // A positive kx leans the shadow's far edge left, as PowerPoint draws it.
    ctx.transform(sx, ty * sx, -tx * sy, sy, 0, 0);
    ctx.translate(-ax, -ay);
  }
  ctx.filter = blur(ctx, s.blur);
  shape(s.color);
  ctx.restore();
}

/** Glow: the shape grown by its radius in the glow's colour, blurred out. */
function glow(ctx: Ctx, color: string, radius: number, path: Path2D) {
  ctx.save();
  ctx.filter = `blur(${(radius * deviceScale(ctx)) / 4}px)`;
  ctx.strokeStyle = color;
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.lineWidth = radius * 1.5;
  ctx.stroke(path);
  ctx.restore();
}

/** Outer shadow and glow, drawn under the object. `shape` fills (or strokes) the object's
 * outline in a colour; `path` is its outline, for glow. */
export function underEffects(
  ctx: Ctx,
  effects: EffectsView | undefined,
  box: Box,
  scale: number,
  shape: (color: string) => void,
  path?: Path2D,
) {
  if (!effects) return;
  if (effects.glow) {
    const [color, radius] = effects.glow;
    if (path) glow(ctx, color, radius, path);
    else {
      ctx.save();
      ctx.filter = `blur(${(radius * deviceScale(ctx)) / 3}px)`;
      shape(color);
      ctx.restore();
    }
  }
  if (effects.shadow) outerShadow(ctx, effects.shadow, box, scale, shape);
}

/** A 3D extrusion's sides drawn flat: the outline repeated towards its depth, darker. */
export function extrusion(
  ctx: Ctx,
  effects: EffectsView | undefined,
  path: Path2D,
  fill: string | undefined,
  scale: number,
) {
  const e = effects?.extrusion;
  if (!e) return;
  const a = (e.direction * Math.PI) / 180;
  const steps = Math.max(1, Math.ceil(e.depth * deviceScale(ctx)));
  ctx.save();
  ctx.fillStyle = e.color ?? fill ?? '#808080';
  for (let i = steps; i >= 1; i--) {
    const d = (e.depth * i) / steps;
    const [dx, dy] = slideOffset(ctx, Math.cos(a) * d, Math.sin(a) * d, scale);
    ctx.save();
    ctx.translate(dx, dy);
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
    ctx.fill(path);
    ctx.restore();
  }
  // The sides in shade, the face lit (drawn over by the body, then `litFace`).
  ctx.fillStyle = 'rgb(0 0 0 / 35%)';
  const [dx, dy] = slideOffset(ctx, Math.cos(a) * e.depth, Math.sin(a) * e.depth, scale);
  ctx.save();
  ctx.translate(dx, dy);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
  ctx.fill(path);
  ctx.restore();
  ctx.restore();
}

/** Inner shadow and a top bevel, over the object's fill, inside its outline. */
export function overEffects(
  ctx: Ctx,
  effects: EffectsView | undefined,
  path: Path2D,
  box: Box,
  scale: number,
) {
  if (!effects) return;
  const inner = effects.innerShadow;
  if (inner) {
    // PowerPoint shows an inner shadow on the side its direction points to (`dir` 225° shades
    // the top and left edges), so the hole that lets it through moves the other way.
    const a = (inner.direction * Math.PI) / 180;
    const [dx, dy] = slideOffset(
      ctx,
      -Math.cos(a) * inner.distance,
      -Math.sin(a) * inner.distance,
      scale,
    );
    const pad = inner.blur * 2 + inner.distance + 10;
    const around = new Path2D();
    around.rect(box.x - pad, box.y - pad, box.w + pad * 2, box.h + pad * 2);
    around.addPath(path, new DOMMatrix([1, 0, 0, 1, dx, dy]));
    ctx.save();
    ctx.clip(path);
    ctx.filter = blur(ctx, inner.blur);
    ctx.fillStyle = inner.color;
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
    ctx.fill(around, 'evenodd');
    ctx.restore();
  }
  const bevel = effects.bevel;
  if (bevel) {
    ctx.save();
    ctx.clip(path);
    // The face a little lighter, as a lit bevel shows it.
    ctx.fillStyle = 'rgb(255 255 255 / 6%)';
    // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
    ctx.fill(path);
    // A round bevel turns most of its light at the very edge: a thin bright rim at the top and
    // a thin shade at the bottom.
    ctx.filter = `blur(${(bevel * deviceScale(ctx)) / 10}px)`;
    const light = ctx.createLinearGradient(box.x, box.y, box.x, box.y + box.h);
    light.addColorStop(0, 'rgb(255 255 255 / 55%)');
    light.addColorStop(0.45, 'rgb(255 255 255 / 0%)');
    light.addColorStop(0.55, 'rgb(0 0 0 / 0%)');
    light.addColorStop(1, 'rgb(0 0 0 / 40%)');
    ctx.strokeStyle = light;
    ctx.setLineDash([]);
    ctx.lineJoin = 'round';
    ctx.lineWidth = bevel * 0.6;
    ctx.stroke(path);
    ctx.restore();
  }
}

// Shared by every editor on the page: scratch canvases, used and cleared within one paint.
let scratchLayer: OffscreenCanvas | undefined;
let scratchMask: OffscreenCanvas | undefined;

function getScratch(
  slot: 'layer' | 'mask',
  w: number,
  h: number,
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | undefined {
  let canvas = slot === 'layer' ? scratchLayer : scratchMask;
  if (!canvas) {
    canvas = new OffscreenCanvas(w, h);
    if (slot === 'layer') scratchLayer = canvas;
    else scratchMask = canvas;
  } else {
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.clearRect(0, 0, w, h);
  return { canvas, ctx };
}

/**
 * Draws `body` with soft edges: into a layer the size of the object on the device, then masked
 * by the outline shrunk by the radius and blurred, so the object fades out over its edge.
 */
export function withSoftEdge(
  ctx: Ctx,
  radius: number | undefined,
  path: Path2D,
  box: Box,
  body: (c: Ctx) => void,
): boolean {
  if (!radius || typeof OffscreenCanvas === 'undefined') return false;
  const t = ctx.getTransform();
  const corners = [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h],
  ].map(([x = 0, y = 0]) => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f]);
  const xs = corners.map((c) => c[0] ?? 0);
  const ys = corners.map((c) => c[1] ?? 0);
  const x0 = Math.floor(Math.min(...xs)) - 2;
  const y0 = Math.floor(Math.min(...ys)) - 2;
  const w = Math.ceil(Math.max(...xs)) + 2 - x0;
  const h = Math.ceil(Math.max(...ys)) + 2 - y0;
  if (w <= 0 || h <= 0 || w * h > 64e6) return false;
  const layer = getScratch('layer', w, h);
  const mask = getScratch('mask', w, h);
  if (!layer || !mask) return false;
  const c = layer.ctx;
  const m = mask.ctx;
  const local = new DOMMatrix([t.a, t.b, t.c, t.d, t.e - x0, t.f - y0]);
  c.setTransform(local);
  body(c);
  const r = Math.min(radius, box.w / 2, box.h / 2);
  m.setTransform(local);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
  m.fill(path);
  m.globalCompositeOperation = 'destination-out';
  m.lineWidth = r * 1.6;
  m.lineJoin = 'miter';
  m.stroke(path);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-in';
  c.filter = `blur(${(r * deviceScale(ctx)) / 4}px)`;
  c.drawImage(mask.canvas, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer.canvas, x0, y0);
  ctx.restore();
  return true;
}

/** A text run's glow and shadow, under its glyphs. */
export function textEffects(ctx: Ctx, run: GlyphRun, y: number, scale: number) {
  const fx = run.effects;
  if (!fx) return;
  if (fx.glow) {
    const [color, radius] = fx.glow;
    ctx.save();
    ctx.filter = `blur(${(radius * deviceScale(ctx)) / 4}px)`;
    ctx.strokeStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineWidth = radius;
    ctx.strokeText(run.text, run.x, y);
    ctx.restore();
  }
  const s = fx.shadow;
  if (s) {
    const a = (s.direction * Math.PI) / 180;
    const [dx, dy] = slideOffset(ctx, Math.cos(a) * s.distance, Math.sin(a) * s.distance, scale);
    ctx.save();
    ctx.filter = blur(ctx, s.blur);
    ctx.fillStyle = s.color;
    ctx.fillText(run.text, run.x + dx, y + dy);
    ctx.restore();
  }
}

/** The 17 underline styles: thickness (heavy twice), dashes in thicknesses, wavy lines. */
export function underline(
  ctx: Ctx,
  run: GlyphRun,
  y: number,
  color: string | CanvasGradient | CanvasPattern,
) {
  const kind = run.underline;
  if (!kind || kind === 'none') return;
  const size = run.font.size;
  const heavy = /Heavy$|^heavy$|^thick$/.test(kind);
  const t = Math.max(1 / deviceScale(ctx), (size / 22) * (heavy ? 2 : 1));
  const top = y + size * 0.12;
  const mid = top + t / 2;
  ctx.save();
  ctx.strokeStyle = run.underlineColor ?? color;
  ctx.lineWidth = t;
  ctx.lineCap = 'butt';
  const dashes: Record<string, number[]> = {
    dotted: [t, t],
    dottedHeavy: [t, t],
    dash: [4 * t, 3 * t],
    dashHeavy: [4 * t, 3 * t],
    dashLong: [8 * t, 3 * t],
    dashLongHeavy: [8 * t, 3 * t],
    dotDash: [4 * t, 2 * t, t, 2 * t],
    dotDashHeavy: [4 * t, 2 * t, t, 2 * t],
    dotDotDash: [4 * t, 2 * t, t, 2 * t, t, 2 * t],
    dotDotDashHeavy: [4 * t, 2 * t, t, 2 * t, t, 2 * t],
  };
  ctx.setLineDash(dashes[kind] ?? []);
  const line = (x0: number, x1: number, at: number) => {
    ctx.beginPath();
    ctx.moveTo(x0, at);
    ctx.lineTo(x1, at);
    ctx.stroke();
  };
  const wave = (x0: number, x1: number, at: number, amp: number) => {
    const step = amp * 1.6;
    ctx.beginPath();
    ctx.moveTo(x0, at);
    for (let x = x0, up = true; x < x1; x += step, up = !up)
      ctx.quadraticCurveTo(x + step / 2, at + (up ? -amp : amp) * 1.5, Math.min(x + step, x1), at);
    ctx.stroke();
  };
  const { x } = run;
  const end = run.x + run.width;
  if (kind === 'dbl') {
    line(x, end, mid);
    line(x, end, mid + t * 2);
  } else if (kind.startsWith('wavy')) {
    const amp = Math.max(t * 0.8, size / 36);
    if (kind === 'wavyDbl') {
      ctx.lineWidth = t * 0.75;
      wave(x, end, mid - amp / 2, amp * 0.75);
      wave(x, end, mid + amp * 1.25, amp * 0.75);
    } else wave(x, end, mid + amp / 2, amp);
  } else if (kind === 'words') {
    // Under the words, not the spaces between them.
    let at = x;
    for (const part of run.text.split(/(\s+)/)) {
      const w = ctx.measureText(part).width;
      if (part && !/^\s+$/.test(part)) line(at, at + w, mid);
      at += w;
    }
  } else line(x, end, mid);
  ctx.restore();
}

/** A 3D object's front face as PowerPoint lights it from the top: lighter. */
export function litFace(ctx: Ctx, effects: EffectsView | undefined, path: Path2D) {
  if (!effects?.extrusion) return;
  ctx.save();
  ctx.fillStyle = 'rgb(255 255 255 / 45%)';
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
  ctx.fill(path);
  ctx.restore();
}
