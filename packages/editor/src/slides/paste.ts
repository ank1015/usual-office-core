// Pasting from other apps (SLIDES-EDIT-012), as PowerPoint for the web does: on the slide, text
// becomes a text box half the slide wide from its middle, keeping the source's formatting; into
// edited text it takes the text's formatting. Paste Options then offers Keep Source Formatting,
// Merge Formatting (bold, italic and underline only) and Paste Text Only, as one undo step.
import type { Op, RunSet } from '@usual-office/core/slides';

import { hasClip, idMaker, ownClip, paste, run } from './commands.ts';
import { insertPictureFiles, PICTURE_TYPES } from './insert/pictures.ts';
import { followLinkFields, pastedReference } from './links/linkFields.ts';
import { measure } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';
import { ordered } from './textEdit.ts';
import type { SlidesView } from './view.ts';

/** `link`: cells of this workbook's sheets, as a link field (SLIDES-TAB-006). */
export type PasteMode = 'keep' | 'merge' | 'text' | 'link';

/** What was last pasted from another app, for Paste Options. */
export type Pasted = {
  where: 'slide' | 'text';
  mode: PasteMode;
  html: string;
  text: string;
  /** The object pasted into, or the text box made. */
  id: string;
  /** The edited text's selection the paste replaced. */
  from: number;
  to: number;
};

type Run = { text: string; set: RunSet };

const BLOCKS = new Set([
  'P',
  'DIV',
  'LI',
  'TR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'UL',
  'OL',
  'TABLE',
]);
const GENERIC = new Set(['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);

// Shared by every editor on the page: a canvas to measure fonts with.
let probe: CanvasRenderingContext2D | null | undefined;

/** A CSS colour as #rrggbb, or `undefined`. */
function hexOf(css: string): string | undefined {
  probe ??= document.createElement('canvas').getContext('2d');
  if (!probe || !css) return undefined;
  probe.fillStyle = '#000001';
  probe.fillStyle = css;
  const value = String(probe.fillStyle);
  return /^#[0-9a-f]{6}$/i.test(value) && value !== '#000001' ? value : undefined;
}

function sizeOf(css: string): number | undefined {
  const m = /^([\d.]+)(px|pt)$/.exec(css.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return Math.round((m[2] === 'px' ? n * 0.75 : n) * 2) / 2 || undefined;
}

function familyOf(css: string): string | undefined {
  const first = css
    .split(',')[0]
    ?.trim()
    .replace(/^["']|["']$/g, '');
  return first && !GENERIC.has(first.toLowerCase()) ? first : undefined;
}

/** The HTML's text, run by run, with the formatting its tags and inline styles give. */
export function htmlRuns(html: string): Run[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const runs: Run[] = [];
  const push = (text: string, set: RunSet) => {
    const last = runs.at(-1);
    if (last && JSON.stringify(last.set) === JSON.stringify(set)) last.text += text;
    else runs.push({ text, set: { ...set } });
  };
  const breakLine = () => {
    const last = runs.at(-1);
    if (last && !last.text.endsWith('\n')) last.text += '\n';
  };
  const walk = (node: Node, set: RunSet) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ');
      if (text.trim() || (runs.length && !runs.at(-1)?.text.endsWith('\n'))) push(text, set);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const tag = node.tagName;
    if (tag === 'STYLE' || tag === 'SCRIPT' || tag === 'HEAD') return;
    if (tag === 'BR') {
      push('\n', set);
      return;
    }
    const next: RunSet = { ...set };
    if (tag === 'B' || tag === 'STRONG' || /^H[1-6]$/.test(tag)) next.bold = true;
    if (tag === 'I' || tag === 'EM') next.italic = true;
    if (tag === 'U') next.underline = 'sng';
    if (tag === 'FONT') {
      const color = hexOf(node.getAttribute('color') ?? '');
      if (color) next.color = color;
      const face = familyOf(node.getAttribute('face') ?? '');
      if (face) next.font = face;
    }
    const s = node.style;
    const weight = s.fontWeight;
    if (weight) next.bold = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
    if (s.fontStyle) next.italic = s.fontStyle === 'italic' || s.fontStyle === 'oblique';
    const decoration = s.textDecorationLine || s.textDecoration;
    if (decoration.includes('underline')) next.underline = 'sng';
    const color = hexOf(s.color);
    if (color) next.color = color;
    const size = sizeOf(s.fontSize);
    if (size) next.size = size;
    const font = familyOf(s.fontFamily);
    if (font) next.font = font;
    const block = BLOCKS.has(tag);
    if (block) breakLine();
    for (const child of node.childNodes) walk(child, next);
    if (block) breakLine();
  };
  walk(doc.body, {});
  // No paragraph mark at the end, and none for empty leading lines.
  const last = runs.at(-1);
  if (last) last.text = last.text.replace(/\n+$/, '');
  return runs.filter((r) => r.text);
}

/** The runs a mode pastes: all the source's formatting, its emphasis only, or the text. */
function runsFor(mode: PasteMode, html: string, text: string): Run[] {
  const plain = text.replace(/\r\n?/g, '\n');
  if (mode === 'text' || !html) return plain ? [{ text: plain, set: {} }] : [];
  // Each run says all it keeps, so none takes the one before it's.
  return htmlRuns(html).map((r) => {
    const emphasis: RunSet = {
      bold: !!r.set.bold,
      italic: !!r.set.italic,
      underline: r.set.underline ?? 'none',
    };
    if (mode === 'merge') return { text: r.text, set: emphasis };
    return {
      text: r.text,
      set: {
        ...emphasis,
        font: r.set.font ?? null,
        size: r.set.size ?? null,
        color: r.set.color ?? null,
      },
    };
  });
}

// Shared by every editor on the page: it only makes each batch's key unique.
let batches = 0;

/** Inserts runs at `at` in an object's text, fitting it, as the one batch `key`. */
function insertRuns(
  book: SlidesBook,
  id: string,
  at: number,
  runs: Run[],
  first: Op[],
  key: string,
) {
  const ops = [...first];
  let offset = at;
  for (const r of runs) {
    ops.push({
      type: 'insertText',
      target: id,
      at: offset,
      text: r.text,
      ...(Object.keys(r.set).length && { properties: r.set }),
    });
    offset += r.text.length;
  }
  if (!run(book, ops, key)) return undefined;
  try {
    const fit = book.deck.fitText(id, measure);
    if (fit.length) book.apply(fit, key);
  } catch {
    // No AutoFit.
  }
  return offset;
}

/** Pastes into the edited text, replacing its selection. */
function intoText(book: SlidesBook, view: SlidesView, p: Pasted): boolean {
  if (p.mode === 'link') return linkIntoText(book, view, p);
  const runs = runsFor(p.mode, p.html, p.text);
  if (!runs.length) return false;
  const first: Op[] =
    p.from === p.to ? [] : [{ type: 'deleteText', target: p.id, from: p.from, to: p.to }];
  book.seal();
  const end = insertRuns(book, p.id, p.from, runs, first, `paste:${++batches}`);
  book.seal();
  if (end === undefined) return false;
  view.set({ editing: { id: p.id, anchor: end, focus: end }, pending: undefined });
  return true;
}

/** Pastes onto the slide as a new text box, selected. */
function ontoSlide(book: SlidesBook, view: SlidesView, p: Pasted): boolean {
  const { slide } = view.state;
  const runs = runsFor(p.mode, p.html, p.text);
  if (!slide || !runs.length) return false;
  const { width, height } = book.deck.summary();
  const add: Op = {
    type: 'addShape',
    id: p.id,
    on: slide,
    kind: 'textBox',
    x: Math.round(width / 4),
    y: Math.round(height / 2),
    width: Math.round(width / 2),
    height: 40,
  };
  book.seal();
  const end = insertRuns(book, p.id, 0, runs, [add], `paste:${++batches}`);
  book.seal();
  if (end === undefined) return false;
  view.set({ objects: [p.id], editing: undefined, focus: 'slide' });
  return true;
}

/** Pastes copied cells into the edited text as a link field to them (SLIDES-TAB-006). */
function linkIntoText(book: SlidesBook, view: SlidesView, p: Pasted): boolean {
  const link = pastedReference(book, p.html);
  if (!link) return false;
  const ops: Op[] =
    p.from === p.to ? [] : [{ type: 'deleteText', target: p.id, from: p.from, to: p.to }];
  ops.push({ type: 'insertField', target: p.id, at: p.from, field: 'link', link });
  book.seal();
  const done = run(book, ops, `paste:${++batches}`);
  book.seal();
  if (!done) return false;
  view.set({ editing: { id: p.id, anchor: p.from + 1, focus: p.from + 1 }, pending: undefined });
  void followLinkFields(book);
  return true;
}

function apply(book: SlidesBook, view: SlidesView, p: Pasted): void {
  if (p.where === 'text' ? intoText(book, view, p) : ontoSlide(book, view, p))
    view.set({ pasted: p.html ? p : undefined });
}

/** Text from another app pasted into the edited text: in its formatting. */
export function pasteIntoText(book: SlidesBook, view: SlidesView, html: string, text: string) {
  const { editing } = view.state;
  if (!editing) return;
  const [from, to] = ordered(editing);
  apply(book, view, { where: 'text', mode: 'text', html, text, id: editing.id, from, to });
}

/** Text from another app pasted on the slide: a text box keeping its formatting. */
export function pasteOnSlide(book: SlidesBook, view: SlidesView, html: string, text: string) {
  const { slide } = view.state;
  if (!slide) return;
  const id = idMaker(book).object(slide);
  apply(book, view, { where: 'slide', mode: 'keep', html, text, id, from: 0, to: 0 });
}

/** Paste Options: the last paste again, in another mode, as its one undo step. */
export function repaste(book: SlidesBook, view: SlidesView, mode: PasteMode): void {
  const p = view.state.pasted;
  if (!p || p.mode === mode) return;
  book.undo();
  apply(book, view, { ...p, mode });
}

/** ⌘V on the slide: what was cut or copied here, else pictures, else text, from the
 * clipboard's data. */
export function pasteData(book: SlidesBook, view: SlidesView, data: DataTransfer): void {
  const text = data.getData('text/plain');
  const files = [...data.files].filter((f) => PICTURE_TYPES.includes(f.type));
  // Cut and Copy here put only text on the clipboard: pictures are another app's.
  if (!files.length && ownClip(text)) {
    paste(book, view);
    return;
  }
  if (files.length) {
    void insertPictureFiles(book, view, files);
    return;
  }
  const html = data.getData('text/html');
  if (html && pasteTable(book, view, html)) return;
  if (html || text) pasteOnSlide(book, view, html, text);
}

/** HTML inside a span with an element's inline style, for the runs it gives. */
function wrap(el: Element | null, inner: string): string {
  const style = el?.getAttribute('style');
  return style ? `<span style="${style.replaceAll('"', '&quot;')}">${inner}</span>` : inner;
}

/** A border's width in px from a CSS length, or 0. */
function borderWidth(css: string): number {
  const m = /^([\d.]+)(px|pt)$/.exec(css.trim());
  if (!m) return 0;
  return m[2] === 'pt' ? Number(m[1]) * (4 / 3) : Number(m[1]);
}

/**
 * An HTML table (a sheet's range, a web page's table) pasted on the slide: a table as wide as
 * the slide, in its middle, with no table style; each cell keeps its text's formatting, fill
 * and borders, its text centred unless the source aligns it (`173-paste-html-table.jpg`).
 * Tab-separated text stays text, as PowerPoint for the web pastes it
 * (`172-paste-tab-separated-text.jpg`).
 */
function pasteTable(book: SlidesBook, view: SlidesView, html: string): boolean {
  const { slide } = view.state;
  const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
  if (!slide || !table) return false;
  // Each source cell at its place in the grid, spans taking the places they cover.
  type Place = { cell: HTMLTableCellElement; row: number; column: number };
  const places: Place[] = [];
  const taken = new Set<string>();
  let columns = 0;
  const rows = [...table.rows];
  for (const [r, tr] of rows.entries()) {
    let c = 0;
    for (const cell of tr.cells) {
      while (taken.has(`${r}:${c}`)) c++;
      places.push({ cell, row: r, column: c });
      for (let dr = 0; dr < Math.max(1, cell.rowSpan); dr++)
        for (let dc = 0; dc < Math.max(1, cell.colSpan); dc++) taken.add(`${r + dr}:${c + dc}`);
      c += Math.max(1, cell.colSpan);
    }
    columns = Math.max(columns, c);
  }
  if (!rows.length || !columns) return false;
  const id = idMaker(book).object(slide);
  const { width, height } = book.deck.summary();
  const cells = places.map((p) => {
    let inner = p.cell.innerHTML;
    if (p.cell.tagName === 'TH') inner = `<b>${inner}</b>`;
    inner = wrap(table, wrap(p.cell.parentElement, wrap(p.cell, inner)));
    const runs = runsFor('keep', inner, p.cell.textContent ?? '');
    // Text without a size is the table's 18 pt.
    return { ...p, runs, size: Math.max(...runs.map((r) => r.set.size ?? 18), 0) };
  });
  // A row is as tall as its largest text and the cells' margins (0.05" each).
  const heights = rows.map((_, r) =>
    Math.max(
      ...cells.filter((c) => c.row === r && Math.max(1, c.cell.rowSpan) === 1).map((c) => c.size),
      12,
    ),
  );
  const rowHeights = heights.map((pt) => Math.round((pt * 1.2 * 4) / 3 + 9.6));
  const total = rowHeights.reduce((a, b) => a + b, 0);
  const column = width / columns;
  const name = (r: number, c: number) => `${id}:r${r + 1}:c${c + 1}`;
  const ops: Op[] = [
    {
      type: 'addShape',
      id,
      on: slide,
      kind: 'table',
      x: 0,
      y: Math.round((height - total) / 2),
      rows: rowHeights.map((h, i) => ({ id: `r${i + 1}`, height: h })),
      columns: Array.from({ length: columns }, (_, i) => ({ id: `c${i + 1}`, width: column })),
    },
    { type: 'setTableStyle', table: id, style: null },
  ];
  const tableFill = hexOf(table.style.backgroundColor || (table.getAttribute('bgcolor') ?? ''));
  const framed = Number(table.getAttribute('border') ?? 0) > 0;
  for (const c of cells) {
    const rowSpan = Math.max(1, c.cell.rowSpan);
    const colSpan = Math.max(1, c.cell.colSpan);
    if (rowSpan > 1 || colSpan > 1)
      ops.push({
        type: 'mergeCells',
        table: id,
        from: `r${c.row + 1}:c${c.column + 1}`,
        to: `r${c.row + rowSpan}:c${c.column + colSpan}`,
      });
    const target = name(c.row, c.column);
    let at = 0;
    for (const r of c.runs) {
      ops.push({
        type: 'insertText',
        target,
        at,
        text: r.text,
        ...(Object.keys(r.set).length && { properties: r.set }),
      });
      at += r.text.length;
    }
    const s = c.cell.style;
    const align = s.textAlign || c.cell.getAttribute('align') || '';
    const paragraph =
      { left: 'left', start: 'left', right: 'right', end: 'right', justify: 'justify' }[align] ??
      'center';
    if (at)
      ops.push({ type: 'formatParagraphs', target, from: 0, to: at, set: { align: paragraph } });
    const fill = hexOf(s.backgroundColor || (c.cell.getAttribute('bgcolor') ?? '')) ?? tableFill;
    const borders: Record<string, unknown> = {};
    for (const side of ['left', 'right', 'top', 'bottom'] as const) {
      const style = s.getPropertyValue(`border-${side}-style`);
      const px = borderWidth(s.getPropertyValue(`border-${side}-width`));
      const color =
        hexOf(s.getPropertyValue(`border-${side}-color`)) ?? hexOf(table.style.color) ?? '#000000';
      if (style && style !== 'none' && px) {
        borders[side] = { width: px, fill: { type: 'solid', color } };
      } else if (framed) borders[side] = { width: 1, fill: { type: 'solid', color } };
    }
    const vertical = { top: 'top', middle: 'middle', bottom: 'bottom' }[s.verticalAlign];
    if (fill || Object.keys(borders).length || vertical)
      ops.push({
        type: 'updateCells',
        cells: [target],
        set: {
          ...(fill && { fill: { type: 'solid', color: fill } }),
          ...(Object.keys(borders).length && { borders }),
          ...(vertical && { anchor: vertical }),
        },
      } as unknown as Op);
  }
  book.seal();
  const ok = run(book, ops, `paste:${++batches}`);
  book.seal();
  if (!ok) return false;
  view.set({ objects: [id], editing: undefined, focus: 'slide', pasted: undefined });
  return true;
}

/** The right-click menu's Paste, which reads the clipboard itself. */
export async function pasteFromClipboard(book: SlidesBook, view: SlidesView): Promise<void> {
  try {
    const data = new DataTransfer();
    const files: File[] = [];
    for (const item of await navigator.clipboard.read()) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (PICTURE_TYPES.includes(type)) files.push(new File([blob], 'Picture', { type }));
        else if (type === 'text/plain' || type === 'text/html')
          data.setData(type, await blob.text());
      }
    }
    for (const f of files) data.items.add(f);
    pasteData(book, view, data);
  } catch {
    // The clipboard could not be read: what was copied here, if anything.
    if (hasClip()) paste(book, view);
  }
}

/** The text menu's Paste: the clipboard's text into the edited text. */
export async function pasteTextFromClipboard(book: SlidesBook, view: SlidesView): Promise<void> {
  let html = '';
  let text = '';
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
      if (item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
    }
  } catch {
    return;
  }
  pasteIntoText(book, view, html, text);
}
