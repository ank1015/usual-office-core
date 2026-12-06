import { resolvedPolicy, may, selectionEditable } from './protection/policy.ts';
// Copy, cut and paste of cells, Paste Special, and Format Painter.
//
// Copying puts the cells on the system clipboard twice: as tab-separated text and as an HTML
// table with their formats, for other apps. It also keeps a copy here, with the cells' inputs,
// formats and borders: pasting that copy (the clipboard's HTML says it is ours) puts back
// everything, formulas moved by the offset. A paste from elsewhere is read as typed input.

import {
  type Border,
  type BorderPatch,
  type BorderRegion,
  type CellFormat,
  type CellRef,
  type CellNote,
  type ClipboardRange,
  type CommentThread,
  type InsertShift,
  type ClipboardValidation,
  type FormatRegion,
  type Op,
  type Range,
  translateFormula,
  transposeFormula,
  type Value,
} from '@usual-office/core/sheets';
import type { ClipboardEvent, KeyboardEvent } from 'react';

import type { Editor } from './editor.tsx';
import { DEFAULT_COLUMN_WIDTH } from './gridGeometry.ts';
import { sheetFilter } from './filter/sheetFilter.ts';
import { widenNumberEntry } from './numberDisplay.ts';
import { filteredRowCount, pasteRows } from './filter/visibleRows.ts';
import { clearedLinks } from './links/links.ts';
import { withTypedLink } from './links/linkUrl.ts';
import { cellsReference, documentLinkOps } from './links/dataLinks.ts';
import { clipboardLinkOf } from '../dataLinks/clipboard.ts';
import type { LinkState } from '@usual-office/core';
import { liveTabOf } from '../dataLinks/live.ts';
import {
  CellBorders,
  CellFormats,
  clipWholeToUsed,
  columnAt,
  intersect,
  SHEET_COLUMNS,
  SHEET_ROWS,
  setLinesOp,
} from './sheetData.ts';

/** What paste puts: everything, or one of Paste special's choices. */
export type PasteMode = 'all' | 'values' | 'format' | 'transposed' | 'widths' | 'formulas' | 'link';

/** And, inside: `typed`, cells from another app put as typed, the cells' formats left alone. */
type Mode = PasteMode | 'typed' | 'typedValues' | 'typedTranspose';

/** Cells copied, relative to the copied range's top-left cell. */
export type Copied = {
  /** Marks the clipboard's HTML, to know a paste is of this copy. */
  id: string;
  /** The editor copied from, by its cell input, which lives as long as the editor does. */
  origin: object;
  sheet: string;
  range: Range;
  /** The rows of the range a filter hid when it was copied: those are left out, as in Sheets,
   * and the rows after them close up. In row order. */
  hiddenRows?: number[];
  rows: number;
  cols: number;
  /** How many of the rows and columns are put on the system clipboard, as text and HTML: whole
   * columns (rows) only as far as the sheet's used end, as Excel copies them. */
  shown: { rows: number; cols: number };
  cells: { row: number; col: number; input: string; value: Value }[];
  /** The formats, as the engine's rectangles of one format each. */
  formats: FormatRegion[];
  /** The cells' links: pasted with the cells, as in Sheets. */
  links?: { row: number; col: number; url: string }[];
  /** The data validation rules in the range, as the engine copies them: a paste of everything
   * puts them on the cells pasted, in place of the rules there, as Excel does. */
  validations?: ClipboardValidation[];
  comments?: CommentThread[];
  notes?: CellNote[];
  merges?: FormatRegion['range'][];
  /** Rectangles of lines above (`horizontal`) and left of (`vertical`) cells, the lines under
   * the last row (`rows`) and right of the last column (`cols`) included. */
  borders: { horizontal: BorderRegion[]; vertical: BorderRegion[] };
  widths: number[];
  /** Tab-separated, as on the clipboard. */
  text: string;
  cut: boolean;
  /** Pasted from elsewhere: a document's link (its Copy Link) the clipboard held too. */
  documentLink?: LinkState;
};

/** The dashed border around what was copied; shown while the workbook is at `version`. */
type Mark = { origin: object; sheet: string; range: Range; version: number };

/** Paint format, waiting for the next selection. */
type Painter = { origin: object; copied: Copied; selection: unknown };

type LastPaste = {
  origin: object;
  sheet: string;
  version: number;
  area: Range;
  copied: Copied;
  replace: (editor: Editor, mode: PasteMode) => void;
};

type State = {
  copied?: Copied | undefined;
  mark?: Mark | undefined;
  painter?: Painter | undefined;
  lastPaste?: LastPaste | undefined;
};

let state: State = {};
const listeners = new Set<() => void>();

function update(next: Partial<State>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const snapshot = () => state;

/** A formula's input moved by an offset: relative references move, `$` parts stay. */
export function translateInput(input: string, rowOffset: number, colOffset: number): string {
  return translateFormula(input, rowOffset, colOffset);
}

/** An active clipboard selection in this editor, including after changing sheets. */
export function activeMark(s: State, editor: Editor) {
  const { mark } = s;
  return mark?.origin === editor.cellInput && mark.version === editor.version ? mark : undefined;
}

/** The copied or cut cells visible on the open sheet. */
export function markOf(s: State, editor: Editor) {
  const mark = activeMark(s, editor);
  return mark?.sheet === editor.sheet ? mark.range : undefined;
}

export function lastPasteOf(s: State, editor: Editor) {
  const last = s.lastPaste;
  if (last?.origin !== editor.cellInput || last.version !== editor.version) return;
  if (last.sheet !== editor.sheet || !sameRange(last.area, editor.selection.last)) return;
  return last;
}

/** Whether Escape has clipboard controls to hide or Format Painter to cancel. */
export function dismissible(editor: Editor): boolean {
  return (
    activeMark(state, editor) !== undefined ||
    state.painter !== undefined ||
    lastPasteOf(state, editor) !== undefined
  );
}

/** Hides the clipboard controls and cancels Format Painter on Escape. */
export function dismiss(editor: Editor): boolean {
  const shown = dismissible(editor);
  if (shown) update({ mark: undefined, painter: undefined, lastPaste: undefined });
  return shown;
}

// ─── Text ────────────────────────────────────────────────────────────────────────────────────

export function display(value: Value): string {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'bool':
      return value.value ? 'TRUE' : 'FALSE';
    case 'empty':
      return '';
    case 'error':
    case 'text':
      return value.value;
  }
}

/** Whether the engine reads `s` (trimmed) as a number, as `cell.rs`'s `is_decimal` does. */
function isDecimal(s: string) {
  return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s);
}

/** An input that the engine reads back as exactly this text. */
export function literal(text: string): string {
  const t = text.trim();
  const other =
    text.startsWith("'") ||
    text.startsWith('=') ||
    t === '' ||
    /^(true|false)$/i.test(t) ||
    isDecimal(t);
  return other ? `'${text}` : text;
}

/** An input that the engine reads back as exactly this value. */
export function valueInput(value: Value): string {
  return value.type === 'text' ? literal(value.value) : display(value);
}

/**
 * Whether a listed cell only shows a value an array formula spilled into it: it has no input of
 * its own.
 */
export function isSpilled(cell: { input: string; value: Value }): boolean {
  return cell.input === '' && cell.value.type !== 'empty';
}

/** Cells as tab-separated text, as Sheets writes it: a cell with a tab or a line break quoted. */
export function toTsv(grid: string[][]): string {
  return grid
    .map((row) =>
      row.map((s) => (/[\t\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s)).join('\t'),
    )
    .join('\n');
}

/** Tab-separated text as cells. A quoted cell may hold tabs, line breaks and doubled quotes. */
export function fromTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let i = 0;
  const s = text.replaceAll('\r\n', '\n');
  while (i <= s.length) {
    let cell: string | undefined;
    if (s[i] === '"') {
      // Quoted only when a closing quote ends the cell: a cell may start with a quote.
      let j = i + 1;
      let out = '';
      for (;;) {
        const q = s.indexOf('"', j);
        if (q === -1) break;
        if (s[q + 1] === '"') {
          out += s.slice(j, q + 1);
          j = q + 2;
          continue;
        }
        if (q + 1 === s.length || s[q + 1] === '\t' || s[q + 1] === '\n') {
          cell = out + s.slice(j, q);
          i = q + 1;
        }
        break;
      }
    }
    if (cell === undefined) {
      let end = i;
      while (end < s.length && s[end] !== '\t' && s[end] !== '\n') end++;
      cell = s.slice(i, end);
      i = end;
    }
    row.push(cell);
    if (i >= s.length) {
      rows.push(row);
      break;
    }
    if (s[i] === '\n') {
      rows.push(row);
      row = [];
    }
    i++;
  }
  // A last line break ends the last row rather than starting an empty one.
  const lastRow = rows.at(-1);
  if (rows.length > 1 && lastRow?.length === 1 && lastRow[0] === '') rows.pop();
  return rows;
}

const escapeHtml = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const CSS_BORDER: Record<Border['style'], string> = {
  hairline: '0.5px solid',
  solid: '1px solid',
  solidMedium: '2px solid',
  solidThick: '3px solid',
  dashed: '1px dashed',
  dotted: '1px dotted',
  dashDot: '1px dashed',
  dashDotDot: '1px dashed',
  mediumDashed: '2px dashed',
  mediumDashDot: '2px dashed',
  mediumDashDotDot: '2px dashed',
  slantDashDot: '2px dashed',
  double: '3px double',
};

/** The CSS alignment of Excel's that CSS has no name for. */
const CSS_ALIGN: Partial<Record<string, string>> = { fill: 'left', distributed: 'justify' };

function formatCss(f: CellFormat | undefined): string[] {
  if (f === undefined) return [];
  const css: string[] = [];
  if (f.fontFamily !== undefined) css.push(`font-family:${f.fontFamily}`);
  if (f.fontSize !== undefined) css.push(`font-size:${f.fontSize}pt`);
  if (f.bold === true) css.push('font-weight:bold');
  if (f.italic === true) css.push('font-style:italic');
  const lines = [f.underline === true ? 'underline' : '', f.strikethrough ? 'line-through' : '']
    .filter(Boolean)
    .join(' ');
  if (lines !== '') css.push(`text-decoration:${lines}`);
  if (f.textColor !== undefined) css.push(`color:${f.textColor}`);
  if (f.fillColor !== undefined) css.push(`background-color:${f.fillColor}`);
  if (f.horizontalAlign !== undefined)
    css.push(`text-align:${CSS_ALIGN[f.horizontalAlign] ?? f.horizontalAlign}`);
  if (f.verticalAlign !== undefined) css.push(`vertical-align:${f.verticalAlign}`);
  if (f.wrap === 'wrap') css.push('white-space:normal;overflow-wrap:break-word');
  return css;
}

const line = (side: string, b: Border | undefined) =>
  b === undefined ? [] : [`border-${side}:${CSS_BORDER[b.style]} ${b.color}`];

/** The copy as an HTML table, with each cell's format, for other apps. */
function toHtml(c: Copied, reference = ''): string {
  const cells = new Map(c.cells.map((cell) => [`${cell.row}:${cell.col}`, cell]));
  const formats = new CellFormats(c.formats);
  const borders = new CellBorders(c.borders);
  const cols = c.widths
    .slice(0, c.shown.cols)
    .map((w) => `<col width="${w}">`)
    .join('');
  let rows = '';
  for (let r = 0; r < c.shown.rows; r++) {
    rows += '<tr>';
    for (let col = 0; col < c.shown.cols; col++) {
      const value = cells.get(`${r}:${col}`)?.value;
      const style = [
        ...formatCss(formats.at(r, col)),
        ...line('top', borders.above(r, col)),
        ...line('bottom', borders.above(r + 1, col)),
        ...line('left', borders.before(r, col)),
        ...line('right', borders.before(r, col + 1)),
      ].join(';');
      const text = value === undefined ? '' : escapeHtml(display(value)).replaceAll('\n', '<br>');
      rows += style === '' ? `<td>${text}</td>` : `<td style="${escapeHtml(style)}">${text}</td>`;
    }
    rows += '</tr>';
  }
  return (
    `<meta charset="utf-8"><table data-usual-office-copy="${c.id}"${reference} ` +
    `style="border-collapse:collapse"><colgroup>${cols}</colgroup><tbody>${rows}</tbody></table>`
  );
}

/** The text of an HTML table cell, its line breaks kept. */
function cellText(node: Node): string {
  let out = '';
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out += (child.textContent ?? '').replaceAll(/\s+/g, ' ');
    else if (child.nodeName === 'BR') out += '\n';
    else if (/^(P|DIV|LI)$/.test(child.nodeName)) out += `\n${cellText(child)}\n`;
    else out += cellText(child);
  }
  return out;
}

/** Colors from inline styles and legacy table attributes, in the engine's opaque hex format. */
function htmlColor(color: string | null | undefined): string | undefined {
  if (!color || !CSS.supports('color', color)) return;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return;
  context.fillStyle = color;
  const normalized = context.fillStyle;
  if (typeof normalized === 'string' && /^#[0-9a-f]{6}$/.test(normalized)) return normalized;
}

function htmlFormat(cell: HTMLTableCellElement): CellFormat {
  const styled = cell.querySelector<HTMLElement>('span[style]');
  const style = cell.style;
  const weight = style.fontWeight || styled?.style.fontWeight;
  const bold =
    weight === 'bold' ||
    Number(weight) >= 600 ||
    cell.tagName === 'TH' ||
    !!cell.querySelector('b,strong');
  const italic =
    style.fontStyle === 'italic' ||
    styled?.style.fontStyle === 'italic' ||
    !!cell.querySelector('i,em');
  const fillColor = htmlColor(style.backgroundColor || cell.getAttribute('bgcolor'));
  const textColor = htmlColor(
    style.color || styled?.style.color || cell.querySelector('font')?.getAttribute('color'),
  );
  return {
    ...(bold ? { bold } : {}),
    ...(italic ? { italic } : {}),
    ...(fillColor ? { fillColor } : {}),
    ...(textColor ? { textColor } : {}),
  };
}

/** An HTML table's text and direct formats from a detached, inert fragment. */
function fromHtml(html: string): { grid: string[][]; formats: FormatRegion[] } | undefined {
  const template = document.createElement('template');
  template.innerHTML = html;
  const table = template.content.querySelector('table');
  if (table === null) return;
  const grid: string[][] = [];
  const formats: FormatRegion[] = [];
  Array.from(table.rows).forEach((tr, r) => {
    grid[r] ??= [];
    let c = 0;
    for (const td of Array.from(tr.cells)) {
      const row = grid[r] ?? [];
      while (row[c] !== undefined) c++;
      const text = cellText(td)
        .split('\n')
        .map((l) => l.trim())
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
      const format = htmlFormat(td);
      if (Object.keys(format).length > 0) formats.push({ range: cellRange(r, c), format });
      for (let dr = 0; dr < Math.max(1, td.rowSpan); dr++) {
        const spanned = (grid[r + dr] ??= []);
        for (let dc = 0; dc < Math.max(1, td.colSpan); dc++) {
          spanned[c + dc] = dr === 0 && dc === 0 ? text : '';
        }
      }
      c += Math.max(1, td.colSpan);
    }
  });
  const width = Math.max(0, ...grid.map((row) => row.length));
  return {
    grid: grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? '')),
    formats,
  };
}

// ─── Copying ─────────────────────────────────────────────────────────────────────────────────

const sameRange = (a: Range, b: Range) =>
  a.startRow === b.startRow &&
  a.startCol === b.startCol &&
  a.endRow === b.endRow &&
  a.endCol === b.endCol;

const inside = (range: Range, row: number, col: number) =>
  row >= range.startRow && row <= range.endRow && col >= range.startCol && col <= range.endCol;

/** A run of the copied rows: the sheet's rows `from` to `to`, at row `at` of the copy. */
type Run = { from: number; to: number; at: number };

/** The runs of rows a copy of `range` holds: all of them, or those between the rows hidden. */
function runsOf(range: Range, hiddenRows: readonly number[] | undefined): Run[] {
  const runs: Run[] = [];
  let from = range.startRow;
  let at = 0;
  for (const hidden of [...(hiddenRows ?? []), range.endRow + 1]) {
    if (hidden > from) {
      runs.push({ from, to: hidden - 1, at });
      at += hidden - from;
    }
    from = hidden + 1;
  }
  return runs;
}

/** Where a row of the sheet is in the copy, if it was copied. */
function copyRowOf(runs: readonly Run[], row: number): number | undefined {
  const run = runs.find((r) => r.from <= row && row <= r.to);
  return run === undefined ? undefined : run.at + row - run.from;
}

/** The row of the sheet a row of the copy was copied from. */
function sheetRowOf(c: Copied, row: number): number {
  const run = runsOf(c.range, c.hiddenRows).find((r) => r.at <= row && row <= r.at + r.to - r.from);
  return run === undefined ? c.range.startRow + row : run.from + row - run.at;
}

/** Rectangles of the sheet's, each value kept, moved into the copy: rows hidden cut out. */
function moved<T extends { range: Range }>(regions: T[], runs: readonly Run[], startCol: number) {
  return runs.flatMap(({ from, to, at }) =>
    regions.flatMap((region) => {
      const part = intersect(region.range, { ...region.range, startRow: from, endRow: to });
      if (part === undefined) return [];
      const range = {
        startRow: part.startRow - from + at,
        endRow: part.endRow - from + at,
        startCol: part.startCol - startCol,
        endCol: part.endCol - startCol,
      };
      return [{ ...region, range }];
    }),
  );
}

let counter = 0;

/**
 * A copy of a range of the editor's open sheet. Formats and borders are copied as rectangles,
 * and cells as the sheet lists them, so a copy of whole columns (or the whole sheet) is as large
 * as what is in them; the text put on the clipboard is cut at the sheet's used end.
 */
export function copyOf(editor: Editor, range: Range, cut: boolean): Copied {
  const { workbook, sheet, view } = editor;
  // The rows a filter hides are not copied (nor cut), as in Sheets: the others close up.
  const hidden = sheetFilter(editor)
    .filtered.filter((r) => r >= range.startRow && r <= range.endRow)
    .toSorted((a, b) => a - b);
  const hiddenRows = hidden.length === 0 ? undefined : hidden;
  const runs = runsOf(range, hiddenRows);
  const rows = range.endRow - range.startRow + 1 - hidden.length;
  const cols = range.endCol - range.startCol + 1;
  const copied = <T extends { row: number; col: number }>(items: T[]) =>
    items.flatMap((item) => {
      const row = inside(range, item.row, item.col) ? copyRowOf(runs, item.row) : undefined;
      return row === undefined ? [] : [{ ...item, row, col: item.col - range.startCol }];
    });
  const source = workbook.copyRange(sheet, range);
  const inputs = new Map(source.cells.map(({ row, col, input }) => [`${row}:${col}`, input]));
  const cells = copied(
    view.cells.map((cell) => ({
      ...cell,
      input: inputs.get(`${cell.row}:${cell.col}`) ?? cell.input,
    })),
  );
  const formats = moved(view.formats.within(range), runs, range.startCol);
  const links = copied(workbook.links(sheet));
  const validations = source.validations ?? [];
  const notes = copied(workbook.notes(sheet));
  const comments = copied(workbook.comments(sheet));
  const merges = view.merges.flatMap((merge) => {
    const part = intersect(merge, range);
    if (!part || !sameRange(part, merge)) return [];
    const [region] = moved([{ range: merge }], runs, range.startCol);
    return region && region.range.endRow - region.range.startRow === merge.endRow - merge.startRow
      ? [region.range]
      : [];
  });
  // The lines above each row copied, and the one under the range's last row: the copy's last.
  const lineRuns = runs.map((run) => (run.to === range.endRow ? { ...run, to: run.to + 1 } : run));
  if (hiddenRows?.at(-1) === range.endRow) {
    lineRuns.push({ from: range.endRow + 1, to: range.endRow + 1, at: rows });
  }
  const horizontal = moved(
    view.borders.within({ ...range, endRow: range.endRow + 1 }, false),
    lineRuns,
    range.startCol,
  );
  const vertical = moved(
    view.borders.within({ ...range, endCol: range.endCol + 1 }, true),
    runs,
    range.startCol,
  );
  const widths = Array.from(
    { length: cols },
    (_, i) => columnAt(view.layout, range.startCol + i)?.width ?? DEFAULT_COLUMN_WIDTH,
  );
  // The text: whole columns (rows) only to the used end, as Excel puts them on the clipboard.
  const used = clipWholeToUsed(range, view.used);
  const shown =
    used === undefined
      ? { rows: 0, cols: 0 }
      : {
          rows: used.endRow - range.startRow + 1 - hidden.filter((r) => r <= used.endRow).length,
          cols: used.endCol - range.startCol + 1,
        };
  const grid = Array.from({ length: shown.rows }, () =>
    Array.from({ length: shown.cols }, () => ''),
  );
  for (const cell of cells) {
    const row = grid[cell.row];
    if (row !== undefined && cell.col < shown.cols) row[cell.col] = display(cell.value);
  }
  counter += 1;
  return {
    id: `${Date.now().toString(36)}-${counter}`,
    origin: editor.cellInput,
    sheet,
    range,
    ...(hiddenRows === undefined ? {} : { hiddenRows }),
    rows,
    cols,
    shown,
    cells,
    formats,
    links,
    notes,
    comments,
    merges,
    ...(validations.length > 0 ? { validations } : {}),
    borders: { horizontal, vertical },
    widths,
    text: toTsv(grid),
    cut,
  };
}

/** Copies (or cuts) the selection: kept here, marked, and its text and HTML returned. */
/** Copy of the selection kept here, as the clipboard's text and HTML: for Copy Link. */
export function copyCells(editor: Editor) {
  return copySelection(editor, false);
}

function copySelection(editor: Editor, cut: boolean) {
  // Sheets copies one range; of several selected, the last.
  const copied = copyOf(editor, editor.selection.last, cut);
  update({
    copied,
    lastPaste: undefined,
    mark: {
      origin: editor.cellInput,
      sheet: editor.sheet,
      range: copied.range,
      version: editor.version,
    },
  });
  // The cells' reference, for Paste Link in a document (LINK-SHEET-001).
  const sheet = editor.workbookId ? liveTabOf(editor.workbookId, editor.sheet) : undefined;
  return {
    text: copied.text,
    html: toHtml(copied, cellsReference(editor.workbookId, sheet, copied.range)),
  };
}

// ─── Pasting ─────────────────────────────────────────────────────────────────────────────────

const NO_BORDERS: BorderPatch = {
  top: null,
  bottom: null,
  left: null,
  right: null,
  innerHorizontal: null,
  innerVertical: null,
};

function cellRange(row: number, col: number): Range {
  return { startRow: row, startCol: col, endRow: row, endCol: col };
}

/**
 * Where a paste goes in one selected range: the copy repeated when the range is a multiple. In
 * whole columns (rows) selected, a smaller copy is repeated only as far as the sheet's used end:
 * each copy is written cell by cell, and past the used end there would be a million.
 */
function tiling(
  target: Range,
  rows: number,
  cols: number,
  used: CellRef | undefined,
  hiddenRows: number,
) {
  let height = Math.max(1, target.endRow - target.startRow + 1 - hiddenRows);
  let width = target.endCol - target.startCol + 1;
  if (target.endRow >= SHEET_ROWS - 1 && rows < height) {
    const reach = (used?.row ?? target.startRow) - target.startRow + 1;
    height = Math.max(1, Math.ceil(reach / rows)) * rows;
  }
  if (target.endCol >= SHEET_COLUMNS - 1 && cols < width) {
    const reach = (used?.col ?? target.startCol) - target.startCol + 1;
    width = Math.max(1, Math.ceil(reach / cols)) * cols;
  }
  const down = height % rows === 0 ? height / rows : 1;
  const across = width % cols === 0 ? width / cols : 1;
  return {
    down,
    across,
    area: {
      startRow: target.startRow,
      startCol: target.startCol,
      endRow: target.startRow + down * rows - 1,
      endCol: target.startCol + across * cols - 1,
    },
  };
}

/** Places a source rectangle, swapping its axes for a transpose. */
function placed(r: Range, top: number, left: number, transposed: boolean): Range {
  return transposed
    ? {
        startRow: top + r.startCol,
        endRow: top + r.endCol,
        startCol: left + r.startRow,
        endCol: left + r.endRow,
      }
    : {
        startRow: top + r.startRow,
        endRow: top + r.endRow,
        startCol: left + r.startCol,
        endCol: left + r.endCol,
      };
}

function annotationOps(
  sheet: string,
  c: Copied,
  place: (row: number, col: number) => CellRef,
): Op[] {
  const ops: Op[] = (c.notes ?? []).map(({ row, col, text }) => ({
    type: 'setNote',
    sheet,
    ...place(row, col),
    text,
  }));
  for (const comment of c.comments ?? []) {
    const thread = crypto.randomUUID();
    for (const [index, message] of comment.messages.entries()) {
      const id = index === 0 ? thread : crypto.randomUUID();
      const { author, text, at, editedAt } = message;
      ops.push(
        index === 0
          ? { type: 'addComment', sheet, ...place(comment.row, comment.col), id, author, text, at }
          : { type: 'replyComment', thread, id, author, text, at },
      );
      if (editedAt !== undefined) ops.push({ type: 'editComment', id, text, at: editedAt });
    }
    if (comment.resolved) ops.push({ type: 'resolveThread', thread, resolved: true });
  }
  return ops;
}

const isTyped = (mode: Mode) =>
  mode === 'typed' || mode === 'typedValues' || mode === 'typedTranspose';
const isTranspose = (mode: Mode) => mode === 'transposed' || mode === 'typedTranspose';
const fullPaste = (mode: Mode) => mode === 'all' || mode === 'widths' || mode === 'transposed';

type PasteRows = ReturnType<typeof pasteRows>;

function linkOps(sheet: string, c: Copied, top: number, left: number, shown: PasteRows): Op[] {
  return runsOf(c.range, c.hiddenRows).flatMap(({ from, to, at }) => {
    const dense = {
      startRow: top + at,
      endRow: top + at + to - from,
      startCol: left,
      endCol: left,
    };
    let source = from;
    return shown.bands(dense).map((band): Op => {
      const end = source + band.endRow - band.startRow;
      const op: Op = {
        type: 'pasteRange',
        sheet,
        at: { row: band.startRow, col: left },
        mode: 'linkToSource',
        source: {
          sheet: c.sheet,
          range: { ...c.range, startRow: source, endRow: end },
          cells: [],
          formats: [],
          borders: [],
          widths: [],
        },
      };
      source = end + 1;
      return op;
    });
  });
}

/** Ops to paste a copy into one tile at (top, left). */
function tileOps(
  editor: Editor,
  c: Copied,
  mode: Mode,
  top: number,
  left: number,
  shown: PasteRows,
): Op[] {
  const { sheet } = editor;
  if (mode === 'link') return linkOps(sheet, c, top, left, shown);
  const transposed = isTranspose(mode);
  const typed = isTyped(mode);
  const place = (row: number, col: number) =>
    transposed
      ? { row: shown.rowAt(top + col), col: left + row }
      : { row: shown.rowAt(top + row), col: left + col };
  const ops: Op[] = [];
  if (mode !== 'format') {
    // A spill is recalculated if its formula is pasted too.
    const formulas = c.cells.filter((cell) => cell.input.startsWith('='));
    for (const cell of c.cells) {
      const to = place(cell.row, cell.col);
      const formula = cell.input.startsWith('=');
      if (mode === 'formulas' && !formula) continue;
      let input = cell.input;
      if (mode === 'values') {
        if (cell.value.type === 'empty') continue;
        input = cell.value.type === 'text' ? `'${cell.value.value}` : valueInput(cell.value);
      } else if (isSpilled(cell)) {
        if (formulas.some((f) => f.row <= cell.row && f.col <= cell.col)) continue;
        input = valueInput(cell.value);
      } else if (formula && !typed) {
        const from = { row: sheetRowOf(c, cell.row), col: c.range.startCol + cell.col };
        input = transposed
          ? transposeFormula(input, from, to)
          : translateInput(input, to.row - from.row, to.col - from.col);
      } else if (mode === 'typedValues' && formula) {
        input = `'${input}`;
      }
      const set = { type: 'setCell', sheet, ...to, input } as const;
      ops.push(...(typed && mode !== 'typedValues' ? withTypedLink(set) : [set]));
    }
  }
  if (fullPaste(mode)) {
    for (const { row, col, url } of c.links ?? []) {
      ops.push({ type: 'setLink', sheet, ...place(row, col), url });
    }
    ops.push(...annotationOps(sheet, c, place));
  }
  if (fullPaste(mode) || mode === 'format' || mode === 'typed' || mode === 'typedTranspose') {
    for (const { range, format } of c.formats) {
      for (const band of shown.bands(placed(range, top, left, transposed)))
        ops.push({ type: 'setFormat', sheet, range: band, format });
    }
  }
  if (fullPaste(mode) || mode === 'format') {
    // A line above a cell is, transposed, a line left of it.
    const lines = [
      ...c.borders.horizontal.map((region) => ({ ...region, vertical: transposed })),
      ...c.borders.vertical.map((region) => ({ ...region, vertical: !transposed })),
    ];
    for (const { range, border, vertical } of lines) {
      const to = placed(range, top, left, transposed);
      for (const band of shown.bands(to)) {
        const rows: [number, number] = [band.startRow, band.endRow];
        const cols: [number, number] = [band.startCol, band.endCol];
        ops.push(
          vertical
            ? setLinesOp(sheet, true, cols, rows, border)
            : setLinesOp(sheet, false, rows, cols, border),
        );
      }
    }
  }
  return ops;
}

/** The ranges of the sheet copied: the range, less the rows a filter hid. */
function copiedRanges(c: Copied): Range[] {
  return runsOf(c.range, c.hiddenRows).map(({ from, to }) => ({
    ...c.range,
    startRow: from,
    endRow: to,
  }));
}

function refusePasteMerge(editor: Editor) {
  editor.setError({
    operation: 'pasteRange',
    code: 'invalid_merge',
    message: "We can't do that to a merged cell.",
  });
}

function sizeForPaste(editor: Editor, rows: number, columns: number): Op[] {
  const { rowCount, columnCount } = editor.view.layout;
  return rows > rowCount || columns > columnCount
    ? [
        {
          type: 'setSheetSize',
          sheet: editor.sheet,
          rows: Math.max(rows, rowCount),
          columns: Math.max(columns, columnCount),
        },
      ]
    : [];
}

/** Sends a live cut to the same move operation as a selection-border drag. */
function cutOps(editor: Editor, c: Copied, sourceMerges: Range[]) {
  if (c.rows === 0 || c.cols === 0) return;
  const { sheet, selection } = editor;
  const { startRow: row, startCol: col } = selection.last;
  const area = { startRow: row, endRow: row + c.rows - 1, startCol: col, endCol: col + c.cols - 1 };
  if (filteredRowCount(sheetFilter(editor).filtered, area.startRow, area.endRow)) {
    editor.setError({
      operation: 'moveRange',
      message: "This action won't work on multiple selections.",
    });
    return;
  }
  const existingMerges = editor.view.merges.filter(
    (merge) => sheet !== c.sheet || !sourceMerges.some((source) => sameRange(source, merge)),
  );
  const single = c.rows === 1 && c.cols === 1;
  const existing = single
    ? existingMerges.find((merge) => merge.startRow === row && merge.startCol === col)
    : undefined;
  if (
    sourceMerges.length !== (c.merges?.length ?? 0) ||
    existingMerges.some(
      (merge) =>
        merge !== existing &&
        intersect(merge, area) &&
        !c.merges?.some((source) => sameRange(placed(source, row, col, false), merge)),
    )
  ) {
    refusePasteMerge(editor);
    return;
  }
  const ops: Op[] = sizeForPaste(editor, area.endRow + 1, area.endCol + 1);
  ops.push({
    type: 'moveRange',
    sourceSheet: c.sheet,
    sources: copiedRanges(c),
    sheet,
    at: { row, col },
  });
  return { ops, areas: [existing ?? area] };
}

/** Ops to paste a copy into every selected range, and the area each one filled. */
function pasteOps(editor: Editor, c: Copied, mode: Mode) {
  if (mode === 'link' && c.documentLink) {
    // A document's link: a link formula in the active cell (LINK-SHEET-004).
    const { row, col } = editor.selection.active;
    return {
      ops: documentLinkOps(editor, c.documentLink),
      areas: [{ startRow: row, endRow: row, startCol: col, endCol: col }],
    };
  }
  const { sheet } = editor;
  const transposed = isTranspose(mode);
  const rows = transposed ? c.cols : c.rows;
  const cols = transposed ? c.rows : c.cols;
  if (rows === 0 || cols === 0) return;
  const ops: Op[] = [];
  const areas: Range[] = [];
  let needRows = editor.view.layout.rowCount;
  let needCols = editor.view.layout.columnCount;
  const body: Op[] = [];
  const { filtered } = sheetFilter(editor);
  const existingMerges = editor.view.merges;
  for (const target of editor.ranges) {
    const merge = existingMerges.find(
      (m) =>
        sameRange(m, target) ||
        (sameRange(target, cellRange(target.startRow, target.startCol)) &&
          inside(m, target.startRow, target.startCol)),
    );
    const anchor = merge ? cellRange(merge.startRow, merge.startCol) : target;
    const hidden = filteredRowCount(filtered, anchor.startRow, anchor.endRow);
    if (
      hidden === anchor.endRow - anchor.startRow + 1 &&
      !sameRange(anchor, cellRange(anchor.startRow, anchor.startCol))
    )
      continue;
    const shown = pasteRows(filtered, anchor.startRow);
    const used = editor.view.used;
    const {
      down,
      across,
      area: dense,
    } = tiling(
      anchor,
      rows,
      cols,
      used && { ...used, row: used.row - filteredRowCount(filtered, anchor.startRow, used.row) },
      hidden,
    );
    const area = {
      ...dense,
      startRow: shown.rowAt(dense.startRow),
      endRow: shown.rowAt(dense.endRow),
    };
    const bands = shown.bands(dense);
    areas.push(merge && rows === 1 && cols === 1 ? merge : area);
    needRows = Math.max(needRows, area.endRow + 1);
    needCols = Math.max(needCols, area.endCol + 1);
    const rules =
      fullPaste(mode) && !transposed && c.hiddenRows === undefined && bands.length === 1;
    if (rules && bands[0]) body.push({ type: 'setDataValidation', sheet, range: bands[0] });
    if (mode !== 'format' && mode !== 'formulas' && mode !== 'link')
      body.push({ type: 'clearCells', sheet, ranges: bands });
    if (fullPaste(mode) || mode === 'format') {
      for (const range of bands)
        body.push(
          { type: 'clearFormat', sheet, range },
          { type: 'setBorders', sheet, range, borders: NO_BORDERS },
        );
    }
    if (mode === 'values' || mode === 'typedValues')
      for (const range of bands)
        body.push({ type: 'setFormat', sheet, range, format: { numberFormat: null } });
    const newMerges: Range[] = [];
    for (let i = 0; i < down; i++) {
      for (let j = 0; j < across; j++) {
        const top = dense.startRow + i * rows;
        const left = area.startCol + j * cols;
        if (fullPaste(mode)) {
          for (const m of c.merges ?? []) {
            const [range, gap] = shown.bands(placed(m, top, left, transposed));
            if (!range || gap) {
              refusePasteMerge(editor);
              return;
            }
            newMerges.push(range);
          }
        }
        body.push(...tileOps(editor, c, mode, top, left, shown));
        if (rules && c.validations !== undefined)
          body.push({
            type: 'pasteValidations',
            sheet,
            at: { row: shown.rowAt(top), col: left },
            source: c.range,
            validations: c.validations,
          });
      }
    }
    const crossesMerge = existingMerges.some(
      (m) =>
        bands.some((band) => intersect(m, band)) &&
        !(m === merge && rows === 1 && cols === 1) &&
        !newMerges.some((next) => sameRange(next, m)),
    );
    if (crossesMerge) {
      refusePasteMerge(editor);
      return;
    }
    for (const range of newMerges) {
      if (!existingMerges.some((m) => sameRange(range, m))) {
        body.push({ type: 'merge', sheet, range, how: 'all' });
      }
    }
    if (mode === 'values' || mode === 'typedValues')
      for (const range of bands)
        body.push({ type: 'setFormat', sheet, range, format: { numberFormat: null } });
    if (mode === 'widths') {
      // Columns side by side of one width are set together.
      for (let i = 0; i < across * cols; i++) {
        const width = c.widths[i % cols] ?? DEFAULT_COLUMN_WIDTH;
        const last = body.at(-1);
        if (last?.type === 'setColumnWidth' && last.width === width && i > 0) last.end += 1;
        else {
          const col = area.startCol + i;
          body.push({ type: 'setColumnWidth', sheet, start: col, end: col, width });
        }
      }
    }
  }
  ops.push(...sizeForPaste(editor, needRows, needCols));
  const policy = resolvedPolicy(editor.workbook.sheets().find((s) => s.id === sheet)?.protection);
  if (policy?.enabled && !editor.workbook.protectionPaused(sheet) && mode !== 'format') {
    // Normal paste into editable cells keeps the destination protection and validation.
    // Paste Special's explicit formatting command still goes through normal permission checks.
    for (const op of body) {
      if (op.type === 'setDataValidation' || op.type === 'pasteValidations') continue;
      if (op.type === 'setFormat' || op.type === 'clearFormat' || op.type === 'setBorders') {
        if (!policy.allowed.includes('formatCells')) continue;
        if (op.type === 'setFormat') {
          const { locked: _locked, hidden: _hidden, ...format } = op.format;
          ops.push({ ...op, format });
          continue;
        }
      }
      ops.push(op);
    }
  } else ops.push(...body);
  if (may(editor, 'formatColumns') && (mode === 'typed' || mode === 'typedTranspose')) {
    const widths = new Map<number, Extract<Op, { type: 'setColumnWidth' }>>();
    const formats = body.filter((op) => op.type === 'setFormat');
    for (const entry of body) {
      if (entry.type !== 'setCell' || !/^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(entry.input)) continue;
      const next = widenNumberEntry(editor.view, entry, formats);
      if (
        next?.type === 'setColumnWidth' &&
        next.width !== undefined &&
        (widths.get(entry.col)?.width ?? 0) < next.width
      )
        widths.set(entry.col, next);
    }
    ops.push(...widths.values());
  }
  return { ops, areas };
}

/** A local snapshot of cells received as text or HTML from another app. */
function externalCopy(editor: Editor, grid: string[][], formats: FormatRegion[]): Copied {
  const cells: Copied['cells'] = [];
  grid.forEach((row, r) =>
    row.forEach((input, col) => {
      if (input !== '') cells.push({ row: r, col, input, value: { type: 'text', value: input } });
    }),
  );
  const rows = grid.length;
  const cols = Math.max(1, ...grid.map((row) => row.length));
  return {
    ...emptyCopy(editor),
    rows,
    cols,
    shown: { rows, cols },
    cells,
    formats,
    range: { startRow: 0, startCol: 0, endRow: rows - 1, endCol: cols - 1 },
  };
}

function emptyCopy(editor: Editor): Copied {
  return {
    id: '',
    origin: editor.cellInput,
    sheet: editor.sheet,
    range: cellRange(0, 0),
    rows: 1,
    cols: 1,
    shown: { rows: 1, cols: 1 },
    cells: [],
    formats: [],
    borders: { horizontal: [], vertical: [] },
    widths: [],
    text: '',
    cut: false,
  };
}

/** Pastes into the original selection again when a Paste Options item is chosen. */
function pasteCopy(editor: Editor, c: Copied, mode: Mode, move: boolean, showOptions = true) {
  const base = { view: editor.view, selection: editor.selection, ranges: editor.ranges };
  const cutMerges = move
    ? editor.workbook.merges(c.sheet).filter((merge) => intersect(merge, c.range))
    : [];
  const group = `paste:${crypto.randomUUID()}`;
  function apply(current: Editor, chosen: Mode, moving: boolean, replace = false) {
    const destination = { ...current, ...base };
    const result = moving ? cutOps(destination, c, cutMerges) : pasteOps(destination, c, chosen);
    if (!result?.ops.length || !current.apply(result.ops, { group, replaceGroup: replace })) return;
    const [area] = result.areas;
    if (result.areas.length !== 1 || !area) {
      update({ lastPaste: undefined });
      return true;
    }
    current.setSelection({
      active: { row: area.startRow, col: area.startCol },
      prior: [],
      last: area,
    });
    if (!showOptions) return true;
    update({
      lastPaste: {
        origin: current.cellInput,
        sheet: current.sheet,
        version: current.version + 1,
        area,
        copied: c,
        replace: (next, option) => {
          const nextMode =
            c.id === '' && !(option === 'link' && c.documentLink) ? externalMode(option) : option;
          if (!nextMode || chosen === nextMode) return;
          const nextMark = activeMark(state, next);
          apply(next, nextMode, move && option === 'all', true);
          if (nextMark && state.lastPaste?.version === next.version + 1) {
            update({ mark: { ...nextMark, version: next.version + 1 } });
          }
        },
      },
    });
    return true;
  }
  return apply(editor, mode, move);
}

/** Whether this mode has the local source it needs. */
export function canPaste(editor: Editor, mode: PasteMode, copied = state.copied) {
  if (mode === 'format' ? !may(editor, 'formatCells') : !selectionEditable(editor)) return false;
  if (mode === 'format' && copied?.id === '') return copied.formats.length > 0;
  // Paste Link also pastes a document's link: with no copy here, the clipboard is read for one.
  if (mode === 'link' && (copied === undefined || copied.documentLink)) return true;
  if (mode === 'formulas' || mode === 'link' || mode === 'widths')
    return copied !== undefined && copied.id !== '' && copied.origin === editor.cellInput;
  return true;
}

/** Pastes this app's copy: a cut moves once, a copy stays marked to paste again. */
function pasteInternal(editor: Editor, c: Copied, mode: PasteMode) {
  if (!canPaste(editor, mode, c)) return;
  const marked = state.copied === c ? activeMark(state, editor) : undefined;
  const move = c.cut && marked !== undefined && mode === 'all';
  if (!pasteCopy(editor, c, mode, move)) return;
  if (move) {
    // A consumed cut cannot be pasted again as a move.
    update({ copied: { ...c, cut: false }, mark: undefined });
  } else if (marked) {
    update({ mark: { ...marked, version: editor.version + 1 } });
  }
}

/** The clipboard's content, from a paste event or the async clipboard. */
type Content = { html: string; text: string };

function ours(content: Content): Copied | undefined {
  const { copied } = state;
  if (copied === undefined) return;
  if (content.html.includes(`data-usual-office-copy="${copied.id}"`)) return copied;
  if (content.html === '' && content.text !== '' && content.text === copied.text) return copied;
}

function externalMode(mode: PasteMode): Mode | undefined {
  switch (mode) {
    case 'all':
      return 'typed';
    case 'values':
      return 'typedValues';
    case 'transposed':
      return 'typedTranspose';
    case 'format':
      return 'format';
    default:
      return;
  }
}

/** Pastes what the clipboard holds into the selection. */
export function paste(editor: Editor, content: Content, mode: PasteMode) {
  const own = ours(content);
  if (own !== undefined) return pasteInternal(editor, own, mode);
  const documentLink = editor.workbookId
    ? clipboardLinkOf(content.html, editor.workbookId)
    : undefined;
  if (mode === 'link' && documentLink) {
    if (canPaste(editor, mode)) editor.apply(documentLinkOps(editor, documentLink));
    return;
  }
  const external = externalMode(mode);
  if (!external || (content.html === '' && content.text === '')) return;
  const parsed = content.html === '' ? undefined : fromHtml(content.html);
  if (mode === 'format' && !parsed?.formats.length) return;
  const copy = externalCopy(editor, parsed?.grid ?? fromTsv(content.text), parsed?.formats ?? []);
  pasteCopy(editor, documentLink ? { ...copy, documentLink } : copy, external, false);
}

// ─── Clipboard events, menus and shortcuts ───────────────────────────────────────────────────

/** The paste mode of the key press that is about to paste (Ctrl+Shift+V pastes values). */
let pending: PasteMode = 'all';

/**
 * Handlers for the cell input: copy, cut and paste events, when the cells (not a cell's text
 * being edited) have the keyboard.
 */
export function clipboardEvents(editor: Editor, editing: boolean) {
  function onCopyOrCut(e: ClipboardEvent<HTMLTextAreaElement>, cut: boolean) {
    if (editing) return;
    e.preventDefault();
    const { text, html } = copySelection(editor, cut);
    e.clipboardData.setData('text/plain', text);
    e.clipboardData.setData('text/html', html);
  }
  return {
    onKeyDownCapture: (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        e.key === 'Enter' &&
        !editing &&
        !e.nativeEvent.isComposing &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        activeMark(state, editor) &&
        state.copied
      ) {
        e.preventDefault();
        e.stopPropagation();
        pasteInternal(editor, state.copied, 'all');
        return;
      }
      if (e.key.toLowerCase() !== 'v' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      pending = e.shiftKey ? 'values' : 'all';
      if (editing || !e.shiftKey) return;
      // A paste event follows at once where the browser pastes on Ctrl+Shift+V. Where it does
      // not (⌘⇧V on a Mac), the clipboard is read instead.
      setTimeout(() => {
        if (pending !== 'values') return;
        pending = 'all';
        void pasteFromMenu(editor, 'values');
      }, 0);
    },
    onCopy: (e: ClipboardEvent<HTMLTextAreaElement>) => onCopyOrCut(e, false),
    onCut: (e: ClipboardEvent<HTMLTextAreaElement>) => onCopyOrCut(e, true),
    onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const mode = pending;
      pending = 'all';
      if (editing) return;
      e.preventDefault();
      paste(
        editor,
        { html: e.clipboardData.getData('text/html'), text: e.clipboardData.getData('text/plain') },
        mode,
      );
    },
  };
}

/** Copy or Cut from a menu: the async clipboard, as there is no clipboard event. */
export function copyFromMenu(editor: Editor, cut: boolean) {
  const { text, html } = copySelection(editor, cut);
  // Kept here even when the system clipboard refuses: paste then uses this copy.
  void navigator.clipboard
    ?.write([
      new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        'text/html': new Blob([html], { type: 'text/html' }),
      }),
    ])
    .catch(() => undefined);
}

/** Paste from a menu: reads the async clipboard, or (refused) pastes the copy kept here. */
export async function pasteFromMenu(editor: Editor, mode: PasteMode) {
  const { copied } = state;
  const marked = copied && activeMark(state, editor);
  // Paste Link with no copy here to link to reads the clipboard for a document's link.
  if (!canPaste(editor, mode, marked || mode !== 'link' ? copied : undefined)) return;
  if (copied && marked) return pasteInternal(editor, copied, mode);
  let content: Content | undefined;
  try {
    const items = await navigator.clipboard.read();
    const read = async (type: string) => {
      const item = items.find((i) => i.types.includes(type));
      return item === undefined ? '' : (await item.getType(type)).text();
    };
    content = { html: await read('text/html'), text: await read('text/plain') };
  } catch {
    // Reading the clipboard is refused without the person's permission: use the copy kept here.
    content = undefined;
  }
  if (content !== undefined) return paste(editor, content, mode);
  if (copied !== undefined) pasteInternal(editor, copied, mode);
}

/** Paste special's Format only, from its shortcut: the copy kept here (other apps' formats are
 * not read). */
export function pasteKept(editor: Editor, mode: PasteMode) {
  const { copied } = state;
  if (copied !== undefined) pasteInternal(editor, copied, mode);
}

/** Whether the context menu can insert the current copy. */
export function canInsertCopy(editor: Editor) {
  return (
    activeMark(state, editor) !== undefined && state.copied?.cut === false && state.copied.rows > 0
  );
}

/** Inserts the copied cells and shifts the destination's cells within the same undo step. */
export function insertCopy(editor: Editor, shift: InsertShift) {
  const c = state.copied;
  if (!c || !canInsertCopy(editor)) return;
  const { sheet } = editor;
  const { startRow: row, startCol: col } = editor.selection.last;
  const range = { ...c.range, endRow: c.range.startRow + c.rows - 1 };
  const links = new Map((c.links ?? []).map((link) => [`${link.row}:${link.col}`, link.url]));
  const source: ClipboardRange = {
    sheet: c.sheet,
    range,
    cells: c.cells
      .filter((cell) => cell.input !== '')
      .map((cell) => {
        const fromRow = sheetRowOf(c, cell.row);
        const toRow = c.range.startRow + cell.row;
        const link = links.get(`${cell.row}:${cell.col}`);
        return {
          row: toRow,
          col: c.range.startCol + cell.col,
          input: translateInput(cell.input, toRow - fromRow, 0),
          ...(link === undefined ? {} : { link }),
        };
      }),
    formats: c.formats.map((f) => ({
      ...f,
      range: placed(f.range, range.startRow, range.startCol, false),
    })),
    borders: [false, true].flatMap((vertical) =>
      (vertical ? c.borders.vertical : c.borders.horizontal).map((b) => ({
        ...b,
        range: placed(b.range, range.startRow, range.startCol, false),
        vertical,
      })),
    ),
    widths: c.widths,
    ...(c.hiddenRows === undefined && c.validations ? { validations: c.validations } : {}),
  };
  const at = { row, col };
  const ops: Op[] = [
    { type: 'insertCopiedCells', sheet, at, source, shift },
    ...annotationOps(sheet, c, (r, column) => ({ row: row + r, col: col + column })),
  ];
  for (const merge of c.merges ?? []) {
    ops.push({ type: 'merge', sheet, range: placed(merge, row, col, false), how: 'all' });
  }
  if (!editor.apply(ops)) return;
  update({ mark: undefined, lastPaste: undefined });
  editor.setSelection({
    active: at,
    last: { startRow: row, startCol: col, endRow: row + c.rows - 1, endCol: col + c.cols - 1 },
    prior: [],
  });
}

/** Clears the format and borders of every selected range. */
export function clearFormatting(editor: Editor) {
  const { sheet } = editor;
  editor.apply([
    ...editor.ranges.flatMap((range): Op[] => [
      { type: 'clearFormat', sheet, range },
      { type: 'setBorders', sheet, range, borders: NO_BORDERS },
    ]),
    ...clearedLinks(editor, editor.ranges),
  ]);
}

// ─── Paint format ────────────────────────────────────────────────────────────────────────────

/** Whether paint format is waiting, in this editor. */
export function painting(s: State, editor: Editor) {
  return s.painter !== undefined && s.painter.origin === editor.cellInput;
}

/** Starts paint format with the selection's format, or cancels it. */
export function togglePaint(editor: Editor) {
  if (painting(state, editor)) return update({ painter: undefined });
  update({
    painter: {
      origin: editor.cellInput,
      copied: copyOf(editor, editor.selection.last, false),
      selection: editor.selection,
    },
  });
}

/** Gives the selection made since paint format started the format it holds, once. */
export function paintSelection(editor: Editor) {
  const { painter } = state;
  if (painter === undefined || painter.origin !== editor.cellInput) return;
  if (painter.selection === editor.selection) return;
  update({ painter: undefined });
  pasteCopy(editor, painter.copied, 'format', false, false);
}
