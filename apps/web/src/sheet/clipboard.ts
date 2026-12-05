// Copy, cut and paste of cells, paste special, paint format and clearing formats, as Google
// Sheets does them.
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
  type ClipboardValidation,
  type FormatRegion,
  type Op,
  type Range,
  translateFormula,
  type Value,
} from '@usual-office/core/sheets';
import type { ClipboardEvent, KeyboardEvent } from 'react';

import type { Editor } from './editor.tsx';
import { DEFAULT_COLUMN_WIDTH } from './gridGeometry.ts';
import { sheetFilter } from './filter/sheetFilter.ts';
import { clearedLinks } from './links/links.ts';
import { withTypedLink } from './links/linkUrl.ts';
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
export type PasteMode = 'all' | 'values' | 'format' | 'transposed' | 'widths' | 'noBorders';

/** And, inside: `typed`, cells from another app put as typed, the cells' formats left alone. */
type Mode = PasteMode | 'typed';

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
  /** Rectangles of lines above (`horizontal`) and left of (`vertical`) cells, the lines under
   * the last row (`rows`) and right of the last column (`cols`) included. */
  borders: { horizontal: BorderRegion[]; vertical: BorderRegion[] };
  widths: number[];
  /** Tab-separated, as on the clipboard. */
  text: string;
  cut: boolean;
};

/** The dashed border around what was copied; shown while the workbook is at `version`. */
type Mark = { origin: object; sheet: string; range: Range; version: number };

/** Paint format, waiting for the next selection. */
type Painter = { origin: object; copied: Copied; selection: unknown };

type State = {
  copied?: Copied | undefined;
  mark?: Mark | undefined;
  painter?: Painter | undefined;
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

/** The range the copy marker shows on the editor's open sheet, if any. */
export function markOf(s: State, editor: Editor): Range | undefined {
  const { mark } = s;
  if (mark === undefined || mark.origin !== editor.cellInput) return;
  if (mark.sheet !== editor.sheet || mark.version !== editor.version) return;
  return mark.range;
}

/** Hides the copy marker and cancels paint format, as Escape does. Says whether it did. */
export function dismiss(editor: Editor): boolean {
  const s = state;
  const shown = markOf(s, editor) !== undefined || s.painter !== undefined;
  if (shown) update({ mark: undefined, painter: undefined });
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
  solid: '1px solid',
  solidMedium: '2px solid',
  solidThick: '3px solid',
  dashed: '1px dashed',
  dotted: '1px dotted',
  double: '3px double',
};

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
  if (f.horizontalAlign !== undefined) css.push(`text-align:${f.horizontalAlign}`);
  if (f.verticalAlign !== undefined) css.push(`vertical-align:${f.verticalAlign}`);
  if (f.wrap === 'wrap') css.push('white-space:normal;overflow-wrap:break-word');
  return css;
}

const line = (side: string, b: Border | undefined) =>
  b === undefined ? [] : [`border-${side}:${CSS_BORDER[b.style]} ${b.color}`];

/** The copy as an HTML table, with each cell's format, for other apps. */
function toHtml(c: Copied): string {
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
    `<meta charset="utf-8"><table data-usual-office-copy="${c.id}" ` +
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

/** An HTML table's cells, spans filled with empty cells; `undefined` without a table. */
export function fromHtml(html: string): string[][] | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (table === null) return;
  const grid: string[][] = [];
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
  return grid.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ''));
}

// ─── Copying ─────────────────────────────────────────────────────────────────────────────────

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
  const cells = copied(view.cells);
  const formats = moved(view.formats.within(range), runs, range.startCol);
  const links = copied(workbook.links(sheet));
  const validations = workbook.copyRange(sheet, range).validations ?? [];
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
    ...(validations.length > 0 ? { validations } : {}),
    borders: { horizontal, vertical },
    widths,
    text: toTsv(grid),
    cut,
  };
}

/** Copies (or cuts) the selection: kept here, marked, and its text and HTML returned. */
function copySelection(editor: Editor, cut: boolean) {
  // Sheets copies one range; of several selected, the last.
  const copied = copyOf(editor, editor.selection.last, cut);
  update({
    copied,
    mark: {
      origin: editor.cellInput,
      sheet: editor.sheet,
      range: copied.range,
      version: editor.version,
    },
  });
  return { text: copied.text, html: toHtml(copied) };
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
function tiling(target: Range, rows: number, cols: number, used: CellRef | undefined) {
  let height = target.endRow - target.startRow + 1;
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

/** Ops to paste a copy into one tile at (top, left). */
function tileOps(
  editor: Editor,
  c: Copied,
  mode: Mode,
  top: number,
  left: number,
  move: boolean,
): Op[] {
  const { sheet } = editor;
  const transposed = mode === 'transposed';
  const place = (row: number, col: number) =>
    transposed ? { row: top + col, col: left + row } : { row: top + row, col: left + col };
  const ops: Op[] = [];
  if (mode !== 'format') {
    // A spilled value comes again from its formula when that is pasted with it; without it,
    // the value is pasted.
    const formulas = c.cells.filter((cell) => cell.input.startsWith('='));
    const spillsFromCopy = (cell: Copied['cells'][number]) =>
      formulas.some((f) => f.row <= cell.row && f.col <= cell.col);
    for (const cell of c.cells) {
      const to = place(cell.row, cell.col);
      let input: string;
      if (mode === 'values' || isSpilled(cell)) {
        if (cell.value.type === 'empty') continue;
        if (mode !== 'values' && spillsFromCopy(cell)) continue;
        input = valueInput(cell.value);
      } else if (cell.input.startsWith('=') && !move && mode !== 'typed') {
        input = translateInput(
          cell.input,
          to.row - sheetRowOf(c, cell.row),
          to.col - (c.range.startCol + cell.col),
        );
      } else {
        input = cell.input;
      }
      const set = { type: 'setCell', sheet, row: to.row, col: to.col, input } as const;
      // Text from another app that is an address is made a link, as typing it does.
      ops.push(...(mode === 'typed' ? withTypedLink(set) : [set]));
    }
    for (const link of mode === 'values' ? [] : (c.links ?? [])) {
      const to = place(link.row, link.col);
      ops.push({ type: 'setLink', sheet, row: to.row, col: to.col, url: link.url });
    }
  }
  /** A rectangle of the copy where it goes: transposed, its rows become columns. */
  const placed = (r: Range): Range =>
    transposed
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
  if (mode !== 'values' && mode !== 'typed') {
    for (const { range, format } of c.formats) {
      ops.push({ type: 'setFormat', sheet, range: placed(range), format });
    }
  }
  if (mode === 'all' || mode === 'format' || mode === 'transposed') {
    // A line above a cell is, transposed, a line left of it.
    const lines = [
      ...c.borders.horizontal.map((region) => ({ ...region, vertical: transposed })),
      ...c.borders.vertical.map((region) => ({ ...region, vertical: !transposed })),
    ];
    for (const { range, border, vertical } of lines) {
      const to = placed(range);
      ops.push(
        vertical
          ? setLinesOp(sheet, true, [to.startCol, to.endCol], [to.startRow, to.endRow], border)
          : setLinesOp(sheet, false, [to.startRow, to.endRow], [to.startCol, to.endCol], border),
      );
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

/** Ops to paste a copy into every selected range, and the area each one filled. */
function pasteOps(editor: Editor, c: Copied, mode: Mode, move: boolean) {
  const { sheet } = editor;
  const transposed = mode === 'transposed';
  const rows = transposed ? c.cols : c.rows;
  const cols = transposed ? c.rows : c.cols;
  const ops: Op[] = [];
  const areas: Range[] = [];
  if (move) {
    for (const source of copiedRanges(c)) {
      ops.push(
        { type: 'clearCells', sheet: c.sheet, ranges: [source] },
        { type: 'clearFormat', sheet: c.sheet, range: source },
        { type: 'setBorders', sheet: c.sheet, range: source, borders: NO_BORDERS },
      );
      if (mode === 'all' && c.validations !== undefined)
        ops.push({ type: 'setDataValidation', sheet: c.sheet, range: source });
    }
  }
  let needRows = editor.view.layout.rowCount;
  let needCols = editor.view.layout.columnCount;
  const body: Op[] = [];
  for (const target of editor.ranges) {
    const { down, across, area } = tiling(target, rows, cols, editor.view.used);
    areas.push(area);
    needRows = Math.max(needRows, area.endRow + 1);
    needCols = Math.max(needCols, area.endCol + 1);
    if (mode === 'widths') {
      // Columns side by side of one width are set together: a whole row copied is 16,384.
      for (let i = 0; i < across * cols; i++) {
        const width = c.widths[i % cols] ?? DEFAULT_COLUMN_WIDTH;
        const last = body.at(-1);
        if (last?.type === 'setColumnWidth' && last.width === width && i > 0) last.end += 1;
        else {
          const col = area.startCol + i;
          body.push({ type: 'setColumnWidth', sheet, start: col, end: col, width });
        }
      }
      continue;
    }
    const rules = mode === 'all' && c.hiddenRows === undefined;
    if (rules) body.push({ type: 'setDataValidation', sheet, range: area });
    if (mode !== 'format') body.push({ type: 'clearCells', sheet, ranges: [area] });
    if (mode !== 'values' && mode !== 'typed') {
      body.push({ type: 'clearFormat', sheet, range: area });
    }
    if (mode === 'all' || mode === 'format' || mode === 'transposed') {
      body.push({ type: 'setBorders', sheet, range: area, borders: NO_BORDERS });
    }
    for (let i = 0; i < down; i++) {
      for (let j = 0; j < across; j++) {
        const top = area.startRow + i * rows;
        const left = area.startCol + j * cols;
        body.push(...tileOps(editor, c, mode, top, left, move));
        if (rules && c.validations !== undefined)
          body.push({
            type: 'pasteValidations',
            sheet,
            at: { row: top, col: left },
            source: c.range,
            validations: c.validations,
          });
      }
    }
  }
  const { rowCount, columnCount } = editor.view.layout;
  if (mode !== 'widths' && (needRows > rowCount || needCols > columnCount)) {
    ops.push({ type: 'setSheetSize', sheet, rows: needRows, columns: needCols });
  } else if (mode === 'widths' && needCols > columnCount) {
    ops.push({ type: 'setSheetSize', sheet, rows: rowCount, columns: needCols });
  }
  const policy = editor.workbook.sheets().find((s) => s.id === sheet)?.protection;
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
  return { ops, areas };
}

/** Pastes cells from another app (or another document), as typed input. */
function pasteText(editor: Editor, grid: string[][]) {
  const cells: Copied['cells'] = [];
  grid.forEach((row, r) =>
    row.forEach((input, col) => {
      if (input !== '') cells.push({ row: r, col, input, value: { type: 'text', value: input } });
    }),
  );
  const rows = grid.length;
  const cols = Math.max(1, ...grid.map((row) => row.length));
  if (rows === 0) return;
  const pasted: Copied = {
    ...emptyCopy(editor),
    rows,
    cols,
    shown: { rows, cols },
    cells,
    range: { startRow: 0, startCol: 0, endRow: rows - 1, endCol: cols - 1 },
  };
  pasteCopy(editor, pasted, 'typed', false);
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

/**
 * Pastes a copy into the selection; a single range ends selecting what was pasted. Returns the
 * areas pasted, or `undefined` when the paste was refused.
 */
function pasteCopy(editor: Editor, c: Copied, mode: Mode, move: boolean) {
  const { ops, areas } = pasteOps(editor, c, mode, move);
  if (!editor.apply(ops)) return;
  const area = areas[0];
  if (areas.length === 1 && area !== undefined && mode !== 'widths') {
    editor.setSelection({
      active: { row: area.startRow, col: area.startCol },
      prior: [],
      last: area,
    });
  }
  return areas;
}

/** Pastes this app's copy: a cut moves (once), a copy stays marked to paste again. */
function pasteInternal(editor: Editor, c: Copied, mode: PasteMode) {
  const marked = state.mark;
  const shown = marked?.origin === editor.cellInput && marked.version === editor.version;
  // A cut whose marker is gone (Escape, an edit, another document) pastes as a copy.
  const move = c.cut && shown && c.origin === editor.cellInput && mode !== 'widths';
  const version = editor.version;
  const areas = pasteCopy(editor, c, mode, move);
  if (areas === undefined) return;
  const area = areas[0];
  if (move && area !== undefined) {
    update({ copied: { ...c, cut: false, sheet: editor.sheet, range: area }, mark: undefined });
  } else if (shown && marked !== undefined) {
    // Still marked after the paste's own change.
    update({ mark: { ...marked, version: version + 1 } });
  }
}

/** The clipboard's content, from a paste event or the async clipboard. */
type Content = { html: string; text: string };

/** Whether the clipboard holds this app's copy that is kept here. */
function ours(content: Content): Copied | undefined {
  const { copied } = state;
  if (copied === undefined) return;
  if (content.html.includes(`data-usual-office-copy="${copied.id}"`)) return copied;
  if (content.html === '' && content.text !== '' && content.text === copied.text) return copied;
}

/** Pastes what the clipboard holds into the selection. */
export function paste(editor: Editor, content: Content, mode: PasteMode) {
  const own = ours(content);
  if (own !== undefined) return pasteInternal(editor, own, mode);
  // Other apps' formats and widths are not read: those choices paste nothing from them.
  if (mode === 'format' || mode === 'widths') return;
  if (content.html === '' && content.text === '') return;
  const grid = (content.html === '' ? undefined : fromHtml(content.html)) ?? fromTsv(content.text);
  pasteText(editor, mode === 'transposed' ? transpose(grid) : grid);
}

function transpose(grid: string[][]): string[][] {
  const cols = Math.max(0, ...grid.map((r) => r.length));
  return Array.from({ length: cols }, (_, c) => grid.map((row) => row[c] ?? ''));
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
  const { copied } = state;
  if (copied !== undefined) pasteInternal(editor, copied, mode);
}

/** Paste special's Format only, from its shortcut: the copy kept here (other apps' formats are
 * not read). */
export function pasteKept(editor: Editor, mode: PasteMode) {
  const { copied } = state;
  if (copied !== undefined) pasteInternal(editor, copied, mode);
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
  pasteCopy(editor, painter.copied, 'format', false);
}
