// Pages of a deck for Notes Page view, PDF and Print (SLIDES-EDIT-011, SLIDES-TAB-005,
// SLIDES-RENDER-006): full slides, notes pages and handouts, each a list of parts (display
// lists placed on the page by a scale and an offset). The painter draws them on a canvas; for
// PDF and Print they become an SVG in which text stays text, in the painter's fonts.
import type { Deck, DisplayList, GlyphRun, Item, TextLine } from '@usual-office/core/slides';

import { measure, cssFont } from '../measure.ts';
import { paintSlide } from '../paint.ts';

/** What the pages are made from: an editor's `SlidesBook`, or a deck read on its own (a viewer). */
export type DeckSource = { readonly deck: Deck };

/** A display list on a page: its items scaled by `scale` from `(x, y)`, clipped to `clip`
 * (in page px) when given, with a hairline frame round it when `frame`. */
export type Part = {
  items: readonly Item[];
  scale: number;
  x: number;
  y: number;
  clip?: { x: number; y: number; width: number; height: number } | undefined;
  frame?: boolean | undefined;
};

export type Page = { slide: string; width: number; height: number; parts: Part[] };

export type Layout = 'slides' | 'notes' | 'handouts';
export const HANDOUTS = [1, 2, 3, 4, 6, 9] as const;
export type Handouts = (typeof HANDOUTS)[number];

/** A white page under handouts' slides. */
const white = (width: number, height: number): Item => ({
  type: 'path',
  id: 'page',
  transform: [1, 0, 0, 1, 0, 0],
  d: `M0 0L${width} 0L${width} ${height}L0 ${height}Z`,
  fill: { type: 'solid', color: '#ffffffff' },
});

function slideList(book: DeckSource, slide: string): DisplayList | undefined {
  try {
    return book.deck.displayList(slide, measure, { now: Date.now() });
  } catch {
    return undefined;
  }
}

/** A slide alone, at its own size. */
export function slidePage(book: DeckSource, slide: string): Page {
  const { width, height } = book.deck.summary();
  const list = slideList(book, slide);
  return {
    slide,
    width,
    height,
    parts: list
      ? [{ items: list.items, scale: 1, x: 0, y: 0, clip: { x: 0, y: 0, width, height } }]
      : [],
  };
}

/** A slide's notes page: its background, the slide in its box, then the page's own objects. */
export function notesPage(book: DeckSource, slide: string): Page | undefined {
  let page;
  try {
    page = book.deck.notesPage(slide, measure, { now: Date.now() });
  } catch {
    return undefined;
  }
  const { width } = book.deck.summary();
  const list = slideList(book, slide);
  const box = page.slideBox;
  const [background, ...rest] = page.items;
  const scale = box.width / width;
  return {
    slide,
    width: page.width,
    height: page.height,
    parts: [
      { items: background ? [background] : [], scale: 1, x: 0, y: 0 },
      ...(list ? [{ items: list.items, scale, x: box.x, y: box.y, clip: box, frame: true }] : []),
      { items: rest, scale: 1, x: 0, y: 0 },
    ],
  };
}

/** How many columns and rows of slides a handout page has. */
function handoutGrid(n: Handouts): { columns: number; rows: number } {
  switch (n) {
    case 1:
      return { columns: 1, rows: 1 };
    case 2:
      return { columns: 1, rows: 2 };
    case 3:
      return { columns: 1, rows: 3 };
    case 4:
      return { columns: 2, rows: 2 };
    case 6:
      return { columns: 2, rows: 3 };
    case 9:
      return { columns: 3, rows: 3 };
  }
}

/** Handouts: `perPage` slides to a page at the notes size, in rows, each framed. With three to
 * a page the slides sit at the left, leaving room for writing, as PowerPoint's do. */
export function handoutPages(
  book: DeckSource,
  slides: readonly string[],
  perPage: Handouts,
): Page[] {
  const summary = book.deck.summary();
  let width = 720;
  let height = 960;
  try {
    const first = slides[0];
    if (first) {
      const p = book.deck.notesPage(first, measure);
      width = p.width;
      height = p.height;
    }
  } catch {
    // The default notes size.
  }
  const { columns, rows } = handoutGrid(perPage);
  const margin = 48;
  const gap = 24;
  const cellW = (width - margin * 2 - gap * (columns - 1)) / (perPage === 3 ? 2 : columns);
  const cellH = (height - margin * 2 - gap * (rows - 1)) / rows;
  const ratio = summary.width / summary.height;
  const w = Math.min(cellW, cellH * ratio);
  const h = w / ratio;
  const pages: Page[] = [];
  for (let i = 0; i < slides.length; i += perPage) {
    const parts: Part[] = [{ items: [white(width, height)], scale: 1, x: 0, y: 0 }];
    slides.slice(i, i + perPage).forEach((slide, k) => {
      const list = slideList(book, slide);
      if (!list) return;
      const column = k % columns;
      const row = Math.floor(k / columns);
      // Three to a page sit at the left, with room for writing at the right.
      const x = perPage === 3 ? margin : margin + column * (cellW + gap) + (cellW - w) / 2;
      const y = margin + row * (cellH + gap) + (cellH - h) / 2;
      parts.push({
        items: list.items,
        scale: w / summary.width,
        x,
        y,
        clip: { x, y, width: w, height: h },
        frame: true,
      });
    });
    pages.push({ slide: slides[i] ?? '', width, height, parts });
  }
  return pages;
}

/** The pages of a layout for the slides given, in order. */
export function deckPages(
  book: DeckSource,
  slides: readonly string[],
  layout: Layout,
  perPage: Handouts = 6,
): Page[] {
  if (layout === 'handouts') return handoutPages(book, slides, perPage);
  return slides.flatMap((s) => {
    const page = layout === 'notes' ? notesPage(book, s) : slidePage(book, s);
    return page ? [page] : [];
  });
}

export type ImageSource = (asset: string) => CanvasImageSource | undefined;

/** Draws a page with the painter, `scale` device px to a page px. */
export function paintPage(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  page: Page,
  scale: number,
  image: ImageSource,
): void {
  for (const part of page.parts) {
    const { items } = part;
    ctx.save();
    if (part.clip) {
      ctx.beginPath();
      ctx.rect(
        part.clip.x * scale,
        part.clip.y * scale,
        part.clip.width * scale,
        part.clip.height * scale,
      );
      ctx.clip();
    }
    paintSlide(
      ctx,
      { slide: page.slide, width: page.width, height: page.height, items } as DisplayList,
      {
        scale: part.scale * scale,
        offset: { x: part.x * scale, y: part.y * scale },
        image,
      },
    );
    ctx.restore();
    if (part.frame && part.clip) {
      ctx.save();
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = Math.max(1, scale * 0.75);
      const c = part.clip;
      ctx.strokeRect(c.x * scale, c.y * scale, c.width * scale, c.height * scale);
      ctx.restore();
    }
  }
}

// ---- The page as an SVG whose text is text (SLIDES-RENDER-006).

type Box = { x0: number; y0: number; x1: number; y1: number };
type Matrix = [number, number, number, number, number, number];

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

function boxOf(m: Matrix, x: number, y: number, w: number, h: number, pad = 0): Box {
  const pts = [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ].map(([px = 0, py = 0]) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]]);
  const xs = pts.map((p) => p[0] ?? 0);
  const ys = pts.map((p) => p[1] ?? 0);
  return {
    x0: Math.min(...xs) - pad,
    y0: Math.min(...ys) - pad,
    x1: Math.max(...xs) + pad,
    y1: Math.max(...ys) + pad,
  };
}

function pathBox(d: string) {
  const n = d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < n.length; i += 2) {
    const x = n[i] ?? 0;
    const y = n[i + 1] ?? 0;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return Number.isFinite(x0)
    ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
    : { x: 0, y: 0, w: 0, h: 0 };
}

/** Where an item draws, in page px, room for lines and effects added. */
function itemBox(item: Item, m: Matrix): Box | undefined {
  switch (item.type) {
    case 'path': {
      const b = pathBox(item.d);
      const pad = (item.line?.width ?? 0) + (item.effects ? 40 : 0);
      return boxOf(mul(m, item.transform), b.x, b.y, b.w, b.h, pad * Math.abs(m[0]));
    }
    case 'image':
      return boxOf(mul(m, item.transform), 0, 0, item.width, item.height, item.effects ? 40 : 0);
    case 'chart':
    case 'frame':
      return boxOf(mul(m, item.transform), 0, 0, item.width, item.height);
    case 'group': {
      const boxes = item.items.map((i) => itemBox(i, m)).filter((b): b is Box => !!b);
      if (!boxes.length) return undefined;
      return {
        x0: Math.min(...boxes.map((b) => b.x0)),
        y0: Math.min(...boxes.map((b) => b.y0)),
        x1: Math.max(...boxes.map((b) => b.x1)),
        y1: Math.max(...boxes.map((b) => b.y1)),
      };
    }
    case 'text':
      return textBox(item, m);
  }
}

function textBox(item: Extract<Item, { type: 'text' }>, m: Matrix): Box | undefined {
  const lines = item.lines;
  if (!lines.length) return undefined;
  const x0 = Math.min(...lines.map((l) => l.x));
  const x1 = Math.max(
    ...lines.map((l) => Math.max(l.x + l.width, ...l.runs.map((r) => r.x + r.width))),
  );
  const y0 = Math.min(...lines.map((l) => l.y));
  const y1 = Math.max(...lines.map((l) => l.y + l.height));
  return boxOf(mul(m, item.transform), x0, y0, x1 - x0, y1 - y0, 2);
}

const meets = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const escape = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c,
  );

/** `#rrggbbaa` as an SVG colour and opacity. */
function color(value: string): { fill: string; opacity: number } {
  if (/^#[0-9a-f]{8}$/i.test(value))
    return { fill: value.slice(0, 7), opacity: parseInt(value.slice(7, 9), 16) / 255 };
  return { fill: value, opacity: 1 };
}

const num = (v: number) => String(Math.round(v * 1000) / 1000);

/** Whether a run is written as SVG text that draws itself: a solid fill and no outline. */
const plain = (run: GlyphRun) => (!run.fill || run.fill.type === 'solid') && !run.outline;

function runSvg(run: GlyphRun, line: TextLine, visible: boolean): string {
  const y = line.baseline - (run.shift || 0);
  const out: string[] = [];
  const fill = color(run.fill?.type === 'solid' ? run.fill.color : '#000000');
  if (visible && run.highlight) {
    const h = color(run.highlight);
    out.push(
      `<rect x="${num(run.x)}" y="${num(line.y)}" width="${num(run.width)}" height="${num(line.height)}" fill="${h.fill}" fill-opacity="${num(h.opacity)}"/>`,
    );
  }
  const style = `font:${cssFont(run.font)};letter-spacing:${num(run.font.spacing)}px;white-space:pre`;
  out.push(
    `<text x="${num(run.x)}" y="${num(y)}" style="${escape(style)}" fill="${visible ? fill.fill : 'transparent'}"${visible && fill.opacity < 1 ? ` fill-opacity="${num(fill.opacity)}"` : ''}>${escape(run.text)}</text>`,
  );
  if (visible) {
    const size = run.font.size;
    const thick = Math.max(1, size / 18);
    const bar = (top: number) =>
      `<rect x="${num(run.x)}" y="${num(top)}" width="${num(run.width)}" height="${num(thick)}" fill="${fill.fill}"${fill.opacity < 1 ? ` fill-opacity="${num(fill.opacity)}"` : ''}/>`;
    if (run.underline && run.underline !== 'none') {
      out.push(bar(y + size * 0.1));
      if (run.underline === 'dbl') out.push(bar(y + size * 0.1 + thick * 2));
    }
    if (run.strike && run.strike !== 'noStrike') {
      out.push(bar(y - size * 0.3));
      if (run.strike === 'dblStrike') out.push(bar(y - size * 0.3 - thick * 2));
    }
  }
  return out.join('');
}

/** A text item as SVG: plain runs drawn as text; the others only as transparent text, their
 * look painted under them. */
function textSvg(item: Extract<Item, { type: 'text' }>, m: Matrix): string {
  const t = mul(m, item.transform).map(num).join(' ');
  const runs = item.lines.flatMap((line) =>
    [...(line.bullet ? [line.bullet] : []), ...line.runs].map((run) =>
      runSvg(run, line, plain(run)),
    ),
  );
  return `<g transform="matrix(${t})">${runs.join('')}</g>`;
}

/** The look of a text item's runs that SVG text cannot give (gradients, outlines), as a text
 * item for the painter. */
function paintedRuns(item: Extract<Item, { type: 'text' }>): Item | undefined {
  const lines = item.lines
    .map((line): TextLine => {
      const { bullet, ...rest } = line;
      const runs = line.runs.filter((r) => !plain(r));
      return bullet && !plain(bullet) ? { ...rest, bullet, runs } : { ...rest, runs };
    })
    .filter((l) => l.runs.length > 0 || l.bullet !== undefined);
  return lines.length ? { ...item, lines } : undefined;
}

/** The page as SVG markup: pictures of what the painter draws, each under the text that
 * comes after it, and the text as text. `picture` turns a canvas into an image's URL. */
export async function pageSvg(
  page: Page,
  image: ImageSource,
  picture: (canvas: HTMLCanvasElement) => Promise<string>,
  resolution = 2,
): Promise<string> {
  // Split the page's parts into layers: a picture layer gathers items until one would cover
  // text already written over it.
  type Entry = { part: Part; item: Item };
  const layers: { pictures: Entry[]; svg: string[]; text: Box[] }[] = [
    { pictures: [], svg: [], text: [] },
  ];
  for (const part of page.parts) {
    const m: Matrix = [part.scale, 0, 0, part.scale, part.x, part.y];
    for (const item of part.items) {
      let layer = layers.at(-1);
      if (!layer) break;
      if (item.type === 'text') {
        const painted = paintedRuns(item);
        if (painted) {
          const box = itemBox(painted, m);
          if (box && layer.text.some((t) => meets(t, box))) {
            layer = { pictures: [], svg: [], text: [] };
            layers.push(layer);
          }
          layer.pictures.push({ part, item: painted });
        }
        const clip = part.clip
          ? `<clipPath id="c${layers.length}-${layer.svg.length}"><rect x="${num(part.clip.x)}" y="${num(part.clip.y)}" width="${num(part.clip.width)}" height="${num(part.clip.height)}"/></clipPath>`
          : '';
        const markup = textSvg(item, m);
        layer.svg.push(
          clip
            ? `${clip}<g clip-path="url(#c${layers.length}-${layer.svg.length})">${markup}</g>`
            : markup,
        );
        const box = itemBox(item, m);
        if (box) layer.text.push(box);
        continue;
      }
      const box = itemBox(item, m);
      if (box && layer.text.some((t) => meets(t, box))) {
        layer = { pictures: [], svg: [], text: [] };
        layers.push(layer);
      }
      layer.pictures.push({ part, item });
    }
  }
  const out: string[] = [];
  for (const layer of layers) {
    if (layer.pictures.length) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(page.width * resolution));
      canvas.height = Math.max(1, Math.round(page.height * resolution));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Each part's items of this layer, in order, as the painter draws them.
        const byPart = new Map<Part, Item[]>();
        for (const e of layer.pictures) byPart.set(e.part, [...(byPart.get(e.part) ?? []), e.item]);
        const sub: Page = {
          ...page,
          parts: page.parts.flatMap((p) => {
            const items = byPart.get(p);
            return items ? [{ ...p, items, frame: false }] : [];
          }),
        };
        paintPage(ctx, sub, resolution, image);
        const url = await picture(canvas);
        out.push(
          `<image href="${escape(url)}" x="0" y="0" width="${num(page.width)}" height="${num(page.height)}" preserveAspectRatio="none"/>`,
        );
      }
    }
    out.push(...layer.svg);
  }
  // The slides' frames, over everything.
  for (const part of page.parts)
    if (part.frame && part.clip)
      out.push(
        `<rect x="${num(part.clip.x)}" y="${num(part.clip.y)}" width="${num(part.clip.width)}" height="${num(part.clip.height)}" fill="none" stroke="#000" stroke-width="0.75"/>`,
      );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${num(page.width)}" height="${num(page.height)}" viewBox="0 0 ${num(page.width)} ${num(page.height)}">${out.join('')}</svg>`;
}

/** Every picture a deck's pages draw, decoded before they are drawn. */
export async function decodeImages(book: DeckSource): Promise<ImageSource> {
  const out = new Map<string, ImageBitmap | HTMLImageElement>();
  await Promise.all(
    book.deck.assets().map(async (a) => {
      if (!a.type.startsWith('image/')) return;
      const bytes = book.deck.assetBytes(a.id);
      if (!bytes) return;
      const blob = new Blob([bytes.slice()], { type: a.type });
      try {
        if (a.type === 'image/svg+xml') {
          // SVG does not decode as a bitmap: as an image element, as the editor draws it.
          const img = new Image();
          img.src = URL.createObjectURL(blob);
          await img.decode();
          out.set(a.id, img);
        } else out.set(a.id, await createImageBitmap(blob));
      } catch {
        // Drawn as an empty box, as the painter does.
      }
    }),
  );
  return (asset) => out.get(asset);
}

/** The faces the deck's text uses, loaded: lists are laid out again after. */
export async function fontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  await document.fonts.ready;
}
