// The painter (SLIDES-RENDER-003): one drawing path for every view. It draws an engine display
// list into a 2D canvas: paths with the canvas's paths and gradients, pictures cropped and
// clipped, and text with `fillText` per run at the engine's positions. Everything it needs is in
// the list, but pictures' decoded bitmaps, which the caller gives by asset.
import type {
  DisplayList,
  EffectsView,
  GlyphRun,
  Item,
  Paint,
  Stroke,
  TextLine,
} from '@usual-office/core/slides';

import { paintChart } from './charts/paintChart.ts';
import { bevelOutline, drawnApart, pictureLook, strokeCompound } from './insert/effects.ts';
import { cssFont } from './measure.ts';
import { linearLightStops } from './render/gradient.ts';
import { pictureFill } from './render/pictureFill.ts';
import { patternStyle } from './render/patterns.ts';
import { paintWarped } from './render/warp.ts';
import {
  extrusion,
  litFace,
  overEffects,
  textEffects,
  underEffects,
  underline,
  withSoftEdge,
} from './render/effects.ts';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Matrix = [number, number, number, number, number, number];

export type PaintOptions = {
  /** Device pixels per slide pixel. */
  scale: number;
  /** A picture asset's decoded bitmap, when it is ready. */
  image?: ((asset: string) => CanvasImageSource | undefined) | undefined;
  /** Objects drawn moved, resized or turned while a gesture goes on: a matrix in slide px put
   * before each one's own, by its id. */
  changed?: ReadonlyMap<string, Matrix> | undefined;
  /** Which items to draw during a gesture: all (default), only static items excluding `changed`
   * (for snapshotting to an offscreen canvas), or only `changed` items composited on top. */
  layer?: 'all' | 'static' | 'changed' | undefined;
  /** Where the slide's top left is on the canvas, in device pixels; nothing is clipped to the
   * slide, so objects off it are drawn over what is around it (the editor's backdrop). */
  offset?: { x: number; y: number } | undefined;
};

/** Paints a slide's display list, its top left at the canvas's origin or at `offset`. */
export function paintSlide(ctx: Ctx, list: DisplayList, options: PaintOptions): void {
  ctx.save();
  const { x = 0, y = 0 } = options.offset ?? {};
  ctx.setTransform(options.scale, 0, 0, options.scale, x, y);
  for (const item of list.items) paintChanged(ctx, item, options);
  ctx.restore();
}

/** An item drawn where a gesture takes it, its own or a group child's. */
function paintChanged(ctx: Ctx, item: Item, options: PaintOptions): void {
  const m = options.changed?.get(item.id);
  const layer = options.layer ?? 'all';
  if (m) {
    if (layer !== 'static') withTransform(ctx, m, () => paintItem(ctx, item, options));
    return;
  }
  if (item.type === 'group' && options.changed?.size) {
    for (const child of item.items) paintChanged(ctx, child, options);
    return;
  }
  if (layer !== 'changed') paintItem(ctx, item, options);
}

function paintItem(ctx: Ctx, item: Item, options: PaintOptions): void {
  switch (item.type) {
    case 'path':
      return paintPath(ctx, item, options);
    case 'image':
      return paintImage(ctx, item, options);
    case 'text':
      return paintText(ctx, item, options);
    case 'group':
      for (const child of item.items) paintItem(ctx, child, options);
      return;
    case 'chart':
      if (item.chart) {
        const chart = item.chart;
        return withTransform(ctx, item.transform, () =>
          paintChart(ctx, chart, item.width, item.height),
        );
      }
      return paintFrame(ctx, item);
    case 'frame': {
      // A kept object's own picture, when its file has one and it is loaded.
      const source = item.picture ? options.image?.(item.picture) : undefined;
      if (source)
        return withTransform(ctx, item.transform, () =>
          ctx.drawImage(source, 0, 0, item.width, item.height),
        );
      return paintFrame(ctx, item);
    }
  }
}

function withTransform(ctx: Ctx, m: Matrix, draw: () => void): void {
  ctx.save();
  ctx.transform(...m);
  try {
    draw();
  } finally {
    ctx.restore();
  }
}

/** The path's points in order, from its absolute commands: each number pair. */
function points(d: string): [number, number][] {
  const numbers = d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) out.push([numbers[i] ?? 0, numbers[i + 1] ?? 0]);
  return out;
}

function bounds(d: string): { x: number; y: number; w: number; h: number } {
  const pts = points(d);
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  let [x0, y0] = pts[0] ?? [0, 0];
  let [x1, y1] = [x0, y0];
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** A paint as a canvas fill or stroke style over a box. */
function style(
  ctx: Ctx,
  paint: Paint,
  box: { x: number; y: number; w: number; h: number },
  options?: PaintOptions,
): string | CanvasGradient | CanvasPattern | undefined {
  switch (paint.type) {
    case 'solid':
      return paint.color;
    case 'linear': {
      // The angle runs clockwise from left to right; the line crosses the whole box.
      const a = (paint.angle * Math.PI) / 180;
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const half = (Math.abs(Math.cos(a)) * box.w + Math.abs(Math.sin(a)) * box.h) / 2;
      const g = ctx.createLinearGradient(
        cx - Math.cos(a) * half,
        cy - Math.sin(a) * half,
        cx + Math.cos(a) * half,
        cy + Math.sin(a) * half,
      );
      for (const stop of linearLightStops(paint.stops)) g.addColorStop(stop.at, stop.color);
      return g;
    }
    case 'path': {
      const [l, t, r, b] = paint.focus;
      const fx = box.x + box.w * ((l + (1 - r)) / 2);
      const fy = box.y + box.h * ((t + (1 - b)) / 2);
      const radius = Math.hypot(box.w, box.h) / (paint.path === 'circle' ? 2 : 1.6);
      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, radius);
      for (const stop of linearLightStops(paint.stops)) g.addColorStop(stop.at, stop.color);
      return g;
    }
    case 'pattern':
      return patternStyle(
        ctx,
        paint.pattern,
        { fg: paint.foreground, bg: paint.background },
        { scale: options?.scale ?? 1, x: options?.offset?.x ?? 0, y: options?.offset?.y ?? 0 },
      );
    case 'image':
      return pictureFill(ctx, paint, box, paint.asset ? options?.image?.(paint.asset) : undefined);
  }
}

function imageSize(source: CanvasImageSource): { w: number; h: number } | undefined {
  if ('naturalWidth' in source) return { w: source.naturalWidth, h: source.naturalHeight };
  if ('width' in source && typeof source.width === 'number')
    return { w: source.width, h: (source as { height: number }).height };
  return undefined;
}

function strokeWith(ctx: Ctx, line: Stroke, box: ReturnType<typeof bounds>): boolean {
  const s = style(ctx, line.paint, box);
  if (s === undefined || line.width <= 0) return false;
  ctx.strokeStyle = s;
  ctx.lineWidth = line.width;
  ctx.lineCap = line.cap as CanvasLineCap;
  ctx.lineJoin = line.join as CanvasLineJoin;
  ctx.setLineDash(line.dash ?? []);
  return true;
}

type PathBounds = { x: number; y: number; w: number; h: number };
type CachedPath = { path: Path2D; box: PathBounds };

// Shared by every editor on the page: kept by the path's item, which is content.
const pathItemCache = new WeakMap<object, CachedPath>();
const MAX_PATH_STRING_CACHE = 512;
// Shared by every editor on the page: kept by the path's text.
const pathStringCache = new Map<string, CachedPath>();

/** Cached `Path2D` and SVG path bounds: keyed by path item identity (`WeakMap`) with a bounded
 * string LRU fallback so repeated frames during drag/resize never re-parse SVG path strings. */
export function cachedPathGeometry(item: { d: string }): CachedPath {
  const byObj = pathItemCache.get(item);
  if (byObj !== undefined) return byObj;
  let entry = pathStringCache.get(item.d);
  if (entry !== undefined) {
    // Refresh LRU order.
    pathStringCache.delete(item.d);
    pathStringCache.set(item.d, entry);
  } else {
    entry = { path: new Path2D(item.d), box: bounds(item.d) };
    if (pathStringCache.size >= MAX_PATH_STRING_CACHE) {
      const oldest = pathStringCache.keys().next().value;
      if (oldest !== undefined) pathStringCache.delete(oldest);
    }
    pathStringCache.set(item.d, entry);
  }
  pathItemCache.set(item, entry);
  return entry;
}

function paintPath(ctx: Ctx, item: Extract<Item, { type: 'path' }>, options: PaintOptions) {
  withTransform(ctx, item.transform, () => {
    const { path, box } = cachedPathGeometry(item);
    const fx = item.effects;
    underEffects(
      ctx,
      fx,
      box,
      options.scale,
      (color) => {
        ctx.fillStyle = color;
        // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
        if (item.fill) ctx.fill(path, 'evenodd');
        else if (item.line && strokeWith(ctx, item.line, box)) {
          ctx.strokeStyle = color;
          ctx.stroke(path);
        }
      },
      item.fill ? path : undefined,
    );
    if (item.fill)
      extrusion(
        ctx,
        fx,
        path,
        item.fill.type === 'solid' ? darker(item.fill.color) : undefined,
        options.scale,
      );
    const body = (c: Ctx) => {
      if (item.fill && item.fillSlide) {
        fillOverSlide(c, item, path, options);
        litFace(c, fx, path);
        overEffects(c, fx, path, box, options.scale);
      } else if (item.fill) {
        const fill = style(c, item.fill, box, options);
        if (fill !== undefined) {
          c.fillStyle = fill;
          // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
          c.fill(path);
          const mode = item.fillMode;
          if (mode && mode !== 'norm') {
            c.fillStyle = mode.startsWith('lighten')
              ? `rgb(255 255 255 / ${mode === 'lighten' ? 40 : 20}%)`
              : `rgb(0 0 0 / ${mode === 'darken' ? 40 : 20}%)`;
            // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
            c.fill(path);
          }
        }
        litFace(c, fx, path);
        overEffects(c, fx, path, box, options.scale);
      }
      if (item.line && strokeWith(c, item.line, box)) {
        if (!strokeCompound(c, path, item.d, item.line)) c.stroke(path);
        if (item.effects?.bevel) bevelOutline(c, path, item.line.width, box);
        c.setLineDash([]);
        paintEnds(c, item.d, item.line);
      }
    };
    if (!withSoftEdge(ctx, fx?.softEdge, path, box, body)) body(ctx);
    if (fx?.reflection) paintReflection(ctx, fx.reflection, box, options, body);
  });
}

/** A shape filled with the slide's background (`useBgFill`): the background laid over the
 * whole slide, showing inside the shape. */
function fillOverSlide(
  c: Ctx,
  item: Extract<Item, { type: 'path' }>,
  path: Path2D,
  options: PaintOptions,
) {
  const [w, h] = item.fillSlide ?? [0, 0];
  if (!item.fill) return;
  c.save();
  c.clip(path);
  const back = new DOMMatrix(item.transform).inverse();
  c.transform(back.a, back.b, back.c, back.d, back.e, back.f);
  const fill = style(c, item.fill, { x: 0, y: 0, w, h }, options);
  if (fill !== undefined) {
    c.fillStyle = fill;
    c.fillRect(0, 0, w, h);
  }
  c.restore();
}

/**
 * A reflection (SLIDES-SHAPE-009): the object mirrored under its box, `distance` below it,
 * showing `size` of it, fading from `opacity` to nothing, blurred by `blur`.
 */
function paintReflection(
  ctx: Ctx,
  r: NonNullable<EffectsView['reflection']>,
  box: { x: number; y: number; w: number; h: number },
  options: PaintOptions,
  body: (c: Ctx) => void,
) {
  const shown = box.h * r.size;
  const scale = options.scale;
  const w = Math.ceil(box.w * scale) + 2;
  const h = Math.ceil(shown * scale) + 2;
  if (w <= 2 || h <= 2 || typeof OffscreenCanvas === 'undefined') return;
  const layer = new OffscreenCanvas(w, h);
  const c = layer.getContext('2d');
  if (!c) return;
  // The object upside down: its bottom edge at the layer's top.
  c.setTransform(scale, 0, 0, -scale, -box.x * scale, (box.y + box.h) * scale);
  body(c);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalCompositeOperation = 'destination-in';
  const fade = c.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0, `rgb(0 0 0 / ${r.opacity})`);
  fade.addColorStop(1, 'rgb(0 0 0 / 0)');
  c.fillStyle = fade;
  c.fillRect(0, 0, w, h);
  ctx.save();
  if (r.blur > 0) ctx.filter = `blur(${(r.blur * scale) / 2}px)`;
  ctx.drawImage(layer, box.x, box.y + box.h + r.distance, w / scale, h / scale);
  ctx.restore();
}

/** A line's head (at its start) and tail (at its end). */
function paintEnds(ctx: Ctx, d: string, line: Stroke) {
  if (!line.head && !line.tail) return;
  const pts = points(d);
  const end = (at: [number, number], from: [number, number], kind: string, size: string) => {
    const angle = Math.atan2(at[1] - from[1], at[0] - from[0]);
    const scale = size === 'sm' ? 2 : size === 'lg' ? 5 : 3;
    const len = Math.max(line.width, 1) * scale;
    ctx.save();
    ctx.translate(at[0], at[1]);
    ctx.rotate(angle);
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    if (kind === 'oval') ctx.ellipse(0, 0, len / 2, len / 2, 0, 0, Math.PI * 2);
    else if (kind === 'diamond') {
      ctx.moveTo(len / 2, 0);
      ctx.lineTo(0, len / 2);
      ctx.lineTo(-len / 2, 0);
      ctx.lineTo(0, -len / 2);
    } else if (kind === 'arrow') {
      ctx.moveTo(-len, -len / 2);
      ctx.lineTo(0, 0);
      ctx.lineTo(-len, len / 2);
      ctx.stroke();
      ctx.restore();
      return;
    } else {
      ctx.moveTo(0, 0);
      ctx.lineTo(-len, -len / 2);
      if (kind === 'stealth') ctx.lineTo(-len * 0.7, 0);
      ctx.lineTo(-len, len / 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };
  const [first, second] = pts;
  const last = pts.at(-1);
  const before = pts.at(-2);
  if (line.head && first && second) end(first, second, line.head.kind, line.head.length);
  if (line.tail && last && before) end(last, before, line.tail.kind, line.tail.length);
}

function paintImage(ctx: Ctx, item: Extract<Item, { type: 'image' }>, options: PaintOptions) {
  withTransform(ctx, item.transform, () => {
    const source = item.asset ? options.image?.(item.asset) : undefined;
    const clip = item.clip ? new Path2D(item.clip) : undefined;
    const outline = clip ?? new Path2D(`M0 0H${item.width}V${item.height}H0Z`);
    underEffects(
      ctx,
      item.effects,
      { x: 0, y: 0, w: item.width, h: item.height },
      options.scale,
      (color) => {
        ctx.fillStyle = color;
        // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- a canvas's fill
        ctx.fill(outline);
        if (item.outline) {
          ctx.lineWidth = item.outline;
          ctx.strokeStyle = color;
          ctx.stroke(outline);
        }
      },
      outline,
    );
    const size = source && imageSize(source);
    if (!source || !size) {
      if (clip) ctx.clip(clip);
      ctx.fillStyle = '#e8e8e8';
      ctx.fillRect(0, 0, item.width, item.height);
      return;
    }
    const [l, t, r, b] = item.crop;
    const sw = size.w * (1 - l - r);
    const sh = size.h * (1 - t - b);
    if (sw <= 0 || sh <= 0) return;
    if (item.alpha !== undefined) ctx.globalAlpha *= item.alpha;
    // Corrections, bevel and soft edges drawn apart, clipped.
    const look =
      drawnApart(item) &&
      pictureLook(ctx, item, source, [size.w * l, size.h * t, sw, sh], clip, options.scale);
    const body = (c: Ctx) => {
      if (look) return c.drawImage(look, 0, 0, item.width, item.height);
      c.save();
      if (clip) c.clip(clip);
      c.drawImage(source, size.w * l, size.h * t, sw, sh, 0, 0, item.width, item.height);
      c.restore();
    };
    body(ctx);
    const reflection = item.effects?.reflection;
    if (reflection)
      paintReflection(
        ctx,
        reflection,
        { x: 0, y: 0, w: item.width, h: item.height },
        options,
        body,
      );
  });
}

function runFill(ctx: Ctx, run: GlyphRun, line: { y: number; height: number }) {
  if (!run.fill) return '#000000';
  if (run.fill.type === 'solid') return run.fill.color;
  return (
    style(ctx, run.fill, { x: run.x, y: line.y, w: run.width, h: line.height }) ??
    ('stops' in run.fill ? run.fill.stops[0]?.color : undefined) ??
    '#000000'
  );
}

function paintRun(
  ctx: Ctx,
  run: GlyphRun,
  line: { y: number; height: number; baseline: number },
  scale: number,
) {
  // Left out of the list when 0.
  const y = line.baseline - (run.shift || 0);
  if (run.highlight) {
    ctx.fillStyle = run.highlight;
    ctx.fillRect(run.x, line.y, run.width, line.height);
  }
  ctx.font = cssFont(run.font);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${run.font.spacing}px`;
  textEffects(ctx, run, y, scale);
  ctx.fillStyle = runFill(ctx, run, line);
  ctx.fillText(run.text, run.x, y);
  if (run.outline && strokeWith(ctx, run.outline, { x: run.x, y: line.y, w: run.width, h: 1 })) {
    ctx.strokeText(run.text, run.x, y);
    ctx.setLineDash([]);
  }
  const size = run.font.size;
  const thick = Math.max(1, size / 18);
  ctx.fillStyle = runFill(ctx, run, line);
  underline(ctx, run, y, ctx.fillStyle);
  if (run.strike && run.strike !== 'noStrike') {
    ctx.fillRect(run.x, y - size * 0.3, run.width, thick);
    if (run.strike === 'dblStrike')
      ctx.fillRect(run.x, y - size * 0.3 - thick * 2, run.width, thick);
  }
}

function paintText(ctx: Ctx, item: Extract<Item, { type: 'text' }>, options: PaintOptions) {
  const scale = options.scale;
  const paintLine = (c: Ctx, line: TextLine) => {
    if (line.bullet?.picture !== undefined) pictureBullet(c, line.bullet, line, options);
    else if (line.bullet) paintRun(c, line.bullet, line, scale);
    for (const run of line.runs) paintRun(c, run, line, scale);
  };
  withTransform(ctx, item.transform, () => {
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    if (item.warp && paintWarped(ctx, item.warp, item.lines, paintLine)) return;
    for (const line of item.lines) paintLine(ctx, line);
  });
}

/** A picture bullet (`a:buBlip`): its picture fitted in a 0.55 em square on the baseline. */
function pictureBullet(ctx: Ctx, run: GlyphRun, line: { baseline: number }, options: PaintOptions) {
  const source = run.picture ? options.image?.(run.picture) : undefined;
  const size = source && imageSize(source);
  if (!source || !size || size.w <= 0 || size.h <= 0) return;
  const side = run.font.size * 0.55;
  const k = side / Math.max(size.w, size.h);
  const w = size.w * k;
  const h = size.h * k;
  ctx.drawImage(source, run.x + (side - w) / 2, line.baseline - side + (side - h) / 2, w, h);
}

/** An object the painter does not draw itself yet (a chart, SmartArt, a kept object): its box. */
function paintFrame(ctx: Ctx, item: Extract<Item, { type: 'chart' | 'frame' }>) {
  withTransform(ctx, item.transform, () => {
    ctx.fillStyle = '#f3f3f3';
    ctx.fillRect(0, 0, item.width, item.height);
    ctx.strokeStyle = '#c8c8c8';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, item.width - 1, item.height - 1);
  });
}

/** A solid colour darkened, for an extrusion's sides without a colour of their own. */
function darker(color: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(color);
  if (!m) return color;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => Math.round(Number.parseInt(h ?? '0', 16) * 0.55));
  return `rgb(${r} ${g} ${b})`;
}
