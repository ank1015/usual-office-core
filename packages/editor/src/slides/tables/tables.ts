// Tables in the editor (SLIDES-TABLE-006, SLIDES-RIBBON-003, -009): inserting one, the cells
// selected in it, moving between cells while editing their text, and the Layout tab's
// commands, each one batch.
import type {
  CellBox,
  DisplayList,
  Item,
  Op,
  TableView,
  TextItem,
} from '@usual-office/core/slides';
import { useSyncExternalStore } from 'react';

import { idMaker, run, selectedObjects } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { plainText } from '../textEdit.ts';
import type { SlidesView } from '../view.ts';

/** A rectangle of cells selected in a table, by row and column index. */
export type CellRange = { table: string; from: [number, number]; to: [number, number] };

// By view: each editor selects its own cells.
const ranges = new WeakMap<SlidesView, CellRange>();
// Shared by every editor on the page: the ranges are kept by view; a change is news to all.
const listeners = new Set<() => void>();
let revision = 0;

/** Whether an edited text's id is a table cell's (`<table>:<row>:<column>`), not the notes'. */
export const isCell = (id: string | undefined): id is string =>
  !!id && id.includes(':') && !id.endsWith(':notes');

export function cellRange(view: SlidesView): CellRange | undefined {
  const range = ranges.get(view);
  // Only while its table is the one object selected and no text is edited.
  if (!range || view.state.objects.length !== 1 || view.state.objects[0] !== range.table)
    return undefined;
  return view.state.editing ? undefined : range;
}

export function setCellRange(view: SlidesView, range: CellRange | undefined): void {
  if (range) ranges.set(view, range);
  else ranges.delete(view);
  revision++;
  for (const listener of listeners) listener();
}

export function useCellRange(view: SlidesView): CellRange | undefined {
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      const stop = view.subscribe(l);
      return () => {
        listeners.delete(l);
        stop();
      };
    },
    () => `${revision}:${view.state.objects.join()}:${view.state.editing ? 1 : 0}`,
  );
  return cellRange(view);
}

export function tableOf(book: SlidesBook, id: string): TableView | null {
  try {
    return book.deck.table(id);
  } catch {
    return null;
  }
}

/** The table a cell name or table id belongs to. */
export const tableIdOf = (name: string) => name.split(':')[0] ?? '';

/** The table being worked on: its cell's text edited, or it alone selected. */
export function currentTable(book: SlidesBook, view: SlidesView): TableView | null {
  const { editing, objects } = view.state;
  if (isCell(editing?.id)) return tableOf(book, tableIdOf(editing.id));
  const only = objects.length === 1 ? objects[0] : undefined;
  return only ? tableOf(book, only) : null;
}

/** A table's laid-out cells, from its group in the display list. */
export function cellBoxes(list: DisplayList | undefined, table: string): CellBox[] {
  const find = (items: readonly Item[]): CellBox[] | undefined => {
    for (const item of items) {
      if (item.type !== 'group') continue;
      if (item.id === table && item.cells) return item.cells;
      const inner = find(item.items);
      if (inner) return inner;
    }
    return undefined;
  };
  return (list && find(list.items)) ?? [];
}

/** A cell's box on the slide (tables are drawn upright). */
export function slideBox(b: CellBox): { x: number; y: number; width: number; height: number } {
  const [a, , , d, e, f] = b.transform;
  return { x: e + b.x * a, y: f + b.y * d, width: b.width * a, height: b.height * d };
}

export function cellAt(boxes: readonly CellBox[], p: { x: number; y: number }) {
  return boxes.find((b) => {
    const r = slideBox(b);
    return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
  });
}

/** The table's outline as laid out: the union of its cells' boxes. */
export function tableBounds(boxes: readonly CellBox[]) {
  if (!boxes.length) return undefined;
  const rs = boxes.map(slideBox);
  const x0 = Math.min(...rs.map((r) => r.x));
  const y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.width));
  const y1 = Math.max(...rs.map((r) => r.y + r.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** The cells (not covered by another's span) inside a range. */
export function cellsIn(t: TableView, range: CellRange): string[] {
  const [r0, r1] = [Math.min(range.from[0], range.to[0]), Math.max(range.from[0], range.to[0])];
  const [c0, c1] = [Math.min(range.from[1], range.to[1]), Math.max(range.from[1], range.to[1])];
  return t.cells
    .filter((c) => !c.merged && c.row >= r0 && c.row <= r1 && c.column >= c0 && c.column <= c1)
    .map((c) => c.name);
}

/** The text targets of the cells selected, or of every cell of a table selected alone. */
export function cellTargets(
  book: SlidesBook,
  view: SlidesView,
): { id: string; from: number; to: number }[] | undefined {
  if (view.state.editing) return undefined;
  const t = currentTable(book, view);
  if (!t) return undefined;
  const range = cellRange(view);
  const names = range ? cellsIn(t, range) : t.cells.filter((c) => !c.merged).map((c) => c.name);
  return names.map((id) => ({ id, from: 0, to: plainText(book, id).length }));
}

/** Starts editing a cell's text, its table the object selected. */
export function editCell(
  view: SlidesView,
  name: string,
  anchor: number,
  focus: number = anchor,
): void {
  setCellRange(view, undefined);
  view.set({
    objects: [tableIdOf(name)],
    editing: { id: name, anchor, focus },
    focus: 'slide',
    pending: undefined,
  });
}

function freeId(taken: Iterable<string>, prefix: string): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(prefix + n)) n++;
  return prefix + n;
}

/** Inserts a table of `columns` × `rows` in the middle of the shown slide and selects it. */
export function insertTable(
  book: SlidesBook,
  view: SlidesView,
  columns: number,
  rows: number,
): string | undefined {
  const { slide } = view.state;
  if (!slide) return undefined;
  const { width, height } = book.deck.summary();
  const tableWidth = Math.min(columns * 160, Math.round(width * 0.8));
  const column = Math.floor(tableWidth / columns);
  // PowerPoint's new rows: 0.4", room for a line of 18 pt text and the cell's margins.
  const row = 38.4;
  const tableHeight = rows * row;
  const id = idMaker(book).object(slide);
  const ok = run(book, [
    {
      type: 'addShape',
      id,
      on: slide,
      kind: 'table',
      x: Math.round((width - column * columns) / 2),
      y: Math.round((height - tableHeight) / 2),
      rows: Array.from({ length: rows }, (_, i) => ({ id: `r${i + 1}`, height: row })),
      columns: Array.from({ length: columns }, (_, i) => ({ id: `c${i + 1}`, width: column })),
    },
  ]);
  if (!ok) return undefined;
  view.set({ objects: [id], drawing: undefined, focus: 'slide' });
  return id;
}

/** The cells in reading order. */
function order(t: TableView) {
  return t.cells.filter((c) => !c.merged).toSorted((a, b) => a.row - b.row || a.column - b.column);
}

/** The cell at a row and column, the one whose span covers it. */
function covering(t: TableView, row: number, column: number) {
  return t.cells.find(
    (c) =>
      !c.merged &&
      row >= c.row &&
      row < c.row + c.rowSpan &&
      column >= c.column &&
      column < c.column + c.columnSpan,
  );
}

/** Moves the caret to the next or previous cell (Tab, Shift-Tab); Tab in the last cell adds a
 * row first. With all of the next cell's text selected, as PowerPoint does. */
export function tabCell(book: SlidesBook, view: SlidesView, back: boolean): boolean {
  const editing = view.state.editing;
  if (!isCell(editing?.id)) return false;
  const table = tableIdOf(editing.id);
  const t = tableOf(book, table);
  if (!t) return false;
  const cells = order(t);
  const at = cells.findIndex((c) => c.name === editing.id);
  if (at < 0) return false;
  let next = cells[back ? at - 1 : at + 1];
  if (!next && !back) {
    const row = freeId(
      t.rows.map(([id]) => id),
      'r',
    );
    book.seal();
    if (!run(book, [{ type: 'insertRows', table, at: t.rows.length, rows: [{ id: row }] }]))
      return true;
    book.seal();
    const grown = tableOf(book, table);
    next = grown ? order(grown).find((c) => c.row === t.rows.length) : undefined;
  }
  if (!next) return true;
  book.seal();
  editCell(view, next.name, 0, plainText(book, next.name).length);
  return true;
}

/** Arrow keys at the text's start or end go to the cell that way. */
export function arrowCell(
  book: SlidesBook,
  view: SlidesView,
  key: string,
  item: TextItem | undefined,
): boolean {
  const editing = view.state.editing;
  if (!isCell(editing?.id) || editing.anchor !== editing.focus) return false;
  const text = plainText(book, editing.id);
  const at = editing.focus;
  const lines = item?.lines ?? [];
  const firstLine = at <= (lines[0]?.to ?? text.length);
  const lastLine = at >= (lines.at(-1)?.from ?? 0);
  const go =
    (key === 'ArrowLeft' && at === 0) ||
    (key === 'ArrowRight' && at === text.length) ||
    (key === 'ArrowUp' && firstLine) ||
    (key === 'ArrowDown' && lastLine);
  if (!go) return false;
  const t = tableOf(book, tableIdOf(editing.id));
  const cell = t?.cells.find((c) => c.name === editing.id);
  if (!t || !cell) return false;
  const [row, column] =
    key === 'ArrowLeft'
      ? [cell.row, cell.column - 1]
      : key === 'ArrowRight'
        ? [cell.row, cell.column + cell.columnSpan]
        : key === 'ArrowUp'
          ? [cell.row - 1, cell.column]
          : [cell.row + cell.rowSpan, cell.column];
  const next = covering(t, row, column);
  if (!next) return key !== 'ArrowLeft' && key !== 'ArrowRight';
  book.seal();
  const length = plainText(book, next.name).length;
  const caret = key === 'ArrowLeft' || key === 'ArrowUp' ? length : 0;
  editCell(view, next.name, caret);
  return true;
}

/** A key in a cell's text: Tab, Shift-Tab and arrows at the ends move between cells. */
export function cellKey(
  book: SlidesBook,
  view: SlidesView,
  e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean },
  item: TextItem | undefined,
): boolean {
  const id = view.state.editing?.id;
  if (!isCell(id)) return false;
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey)
    return tabCell(book, view, e.shiftKey);
  if (e.key.startsWith('Arrow') && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey)
    return arrowCell(book, view, e.key, item);
  return false;
}

/** The rows and columns the Layout commands act on: the selection's, or the edited cell's. */
export function target(book: SlidesBook, view: SlidesView) {
  const t = currentTable(book, view);
  if (!t) return undefined;
  const range = cellRange(view);
  const editing = view.state.editing;
  const cell = editing ? t.cells.find((c) => c.name === editing.id) : undefined;
  let r0 = 0;
  let r1 = t.rows.length - 1;
  let c0 = 0;
  let c1 = t.columns.length - 1;
  if (range) {
    [r0, r1] = [Math.min(range.from[0], range.to[0]), Math.max(range.from[0], range.to[0])];
    [c0, c1] = [Math.min(range.from[1], range.to[1]), Math.max(range.from[1], range.to[1])];
  } else if (cell) {
    [r0, r1] = [cell.row, cell.row + cell.rowSpan - 1];
    [c0, c1] = [cell.column, cell.column + cell.columnSpan - 1];
  }
  return {
    t,
    rows: t.rows.slice(r0, r1 + 1).map(([id]) => id),
    columns: t.columns.slice(c0, c1 + 1).map(([id]) => id),
    r0,
    r1,
    c0,
    c1,
    whole: !range && !cell,
  };
}

export function insertRows(book: SlidesBook, view: SlidesView, below: boolean): void {
  const at = target(book, view);
  if (!at) return;
  const id = freeId(
    at.t.rows.map(([r]) => r),
    'r',
  );
  run(book, [
    {
      type: 'insertRows',
      table: at.t.id,
      at: below ? at.r1 + 1 : at.r0,
      rows: [{ id }],
    },
  ]);
}

export function insertColumns(book: SlidesBook, view: SlidesView, right: boolean): void {
  const at = target(book, view);
  if (!at) return;
  const id = freeId(
    at.t.columns.map(([c]) => c),
    'c',
  );
  const width = at.t.columns[right ? at.c1 : at.c0]?.[1];
  run(book, [
    {
      type: 'insertColumns',
      table: at.t.id,
      at: right ? at.c1 + 1 : at.c0,
      columns: [{ id, ...(width ? { width } : {}) }],
    },
  ]);
}

/** A circle on a column's (or row's) edge, clicked: a column or row inserted there, its first
 * cell edited, as PowerPoint for the web does. A column shares the table's width with the
 * others, which narrow in proportion; a row is as tall as the one it follows. */
export function insertAtEdge(
  book: SlidesBook,
  view: SlidesView,
  table: string,
  axis: 'column' | 'row',
  at: number,
): void {
  const t = tableOf(book, table);
  if (!t) return;
  const ops: Op[] = [];
  if (axis === 'column') {
    const id = freeId(
      t.columns.map(([c]) => c),
      'c',
    );
    const total = t.columns.reduce((sum, [, w]) => sum + w, 0);
    const n = t.columns.length;
    const keep = n / (n + 1);
    for (const [column, width] of t.columns)
      ops.push({ type: 'setColumnWidth', table, column, width: Math.max(8, width * keep) });
    ops.push({ type: 'insertColumns', table, at, columns: [{ id, width: total / (n + 1) }] });
  } else {
    const id = freeId(
      t.rows.map(([r]) => r),
      'r',
    );
    ops.push({ type: 'insertRows', table, at, rows: [{ id }] });
  }
  if (!run(book, ops)) return;
  book.seal();
  const grown = tableOf(book, table);
  const first = grown?.cells.find((c) =>
    axis === 'column' ? c.row === 0 && c.column === at : c.column === 0 && c.row === at,
  );
  if (first) editCell(view, first.name, 0);
}

export function deleteRows(book: SlidesBook, view: SlidesView): void {
  const at = target(book, view);
  if (!at) return;
  if (at.rows.length >= at.t.rows.length) return deleteTable(book, view);
  view.set({ editing: undefined });
  setCellRange(view, undefined);
  run(book, [{ type: 'deleteRows', table: at.t.id, rows: at.rows }]);
}

export function deleteColumns(book: SlidesBook, view: SlidesView): void {
  const at = target(book, view);
  if (!at) return;
  if (at.columns.length >= at.t.columns.length) return deleteTable(book, view);
  view.set({ editing: undefined });
  setCellRange(view, undefined);
  run(book, [{ type: 'deleteColumns', table: at.t.id, columns: at.columns }]);
}

export function deleteTable(book: SlidesBook, view: SlidesView): void {
  const t = currentTable(book, view);
  if (!t) return;
  setCellRange(view, undefined);
  view.set({ editing: undefined, objects: [] });
  run(book, [{ type: 'deleteShapes', shapes: [t.id] }]);
}

export function mergeCells(book: SlidesBook, view: SlidesView): void {
  const at = target(book, view);
  const range = cellRange(view);
  if (!at || !range) return;
  const from = `${at.rows[0]}:${at.columns[0]}`;
  const to = `${at.rows.at(-1)}:${at.columns.at(-1)}`;
  if (run(book, [{ type: 'mergeCells', table: at.t.id, from, to }])) {
    setCellRange(view, undefined);
    editCell(view, `${at.t.id}:${from}`, 0);
  }
}

/** `n` free ids after those in `list`. */
function freeIds(list: string[], prefix: string, n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(freeId([...list, ...out], prefix));
  return out;
}

export function splitCell(book: SlidesBook, view: SlidesView, columns: number, rows: number): void {
  const at = target(book, view);
  if (!at) return;
  const cell = at.t.cells.find((c) => !c.merged && c.row === at.r0 && c.column === at.c0);
  if (!cell) return;
  const taken = { rows: at.t.rows.map(([r]) => r), columns: at.t.columns.map(([c]) => c) };

  const newRows = Math.max(0, rows - cell.rowSpan);
  const newColumns = Math.max(0, columns - cell.columnSpan);
  run(book, [
    {
      type: 'splitCell',
      cell: cell.name,
      ...(rows > 1 ? { rows } : {}),
      ...(columns > 1 ? { columns } : {}),
      ids: {
        rows: freeIds(taken.rows, 'r', newRows),
        columns: freeIds(taken.columns, 'c', newColumns),
      },
    },
  ]);
}

export function distribute(book: SlidesBook, view: SlidesView, axis: 'rows' | 'columns'): void {
  const at = target(book, view);
  if (!at) return;
  const list = axis === 'rows' ? at.rows : at.columns;
  run(book, [
    {
      type: 'distribute',
      table: at.t.id,
      axis,
      ...(at.whole || list.length < 2 ? {} : { [axis]: list }),
    },
  ]);
}

/** Selects the edited cell's (or the selection's) row, column, or the whole table. */
export function selectPart(
  book: SlidesBook,
  view: SlidesView,
  part: 'cell' | 'row' | 'column' | 'table',
) {
  const at = target(book, view);
  if (!at) return;
  const last: [number, number] = [at.t.rows.length - 1, at.t.columns.length - 1];
  const range: CellRange =
    part === 'row'
      ? { table: at.t.id, from: [at.r0, 0], to: [at.r1, last[1]] }
      : part === 'column'
        ? { table: at.t.id, from: [0, at.c0], to: [last[0], at.c1] }
        : part === 'table'
          ? { table: at.t.id, from: [0, 0], to: last }
          : { table: at.t.id, from: [at.r0, at.c0], to: [at.r1, at.c1] };
  view.set({ editing: undefined, objects: [at.t.id] });
  setCellRange(view, range);
}

/** The cells the cell commands act on: the selection, the edited cell, or the whole table. */
export function targetCells(book: SlidesBook, view: SlidesView): string[] {
  const at = target(book, view);
  if (!at) return [];
  return cellsIn(at.t, { table: at.t.id, from: [at.r0, at.c0], to: [at.r1, at.c1] });
}

export function updateCells(book: SlidesBook, view: SlidesView, set: object): void {
  const cells = targetCells(book, view);
  if (!cells.length) return;
  book.seal();
  run(book, [{ type: 'updateCells', cells, set } as Op]);
  book.seal();
}

/** Clears the selected cells' text: Delete with cells selected. */
export function clearCells(book: SlidesBook, view: SlidesView): boolean {
  const range = cellRange(view);
  const t = range ? tableOf(book, range.table) : null;
  if (!range || !t) return false;
  const ops: Op[] = cellsIn(t, range)
    .filter((name) => plainText(book, name).length > 0)
    .map((name) => ({ type: 'setPlainText', target: name, text: '' }));
  if (ops.length) run(book, ops);
  return true;
}

/** Whether a table object is selected (for the contextual tabs). */
export function tableSelected(book: SlidesBook, view: SlidesView): boolean {
  if (isCell(view.state.editing?.id)) return true;
  const objects = selectedObjects(book, view);
  return objects.length === 1 && objects[0]?.kind === 'table';
}

/**
 * Rows grow to their text, as PowerPoint's do: a row laid out taller than its height takes the
 * laid-out height, so the table's frame holds its rows. No undo step of its own.
 */
export function fitRows(
  book: SlidesBook,
  list: DisplayList | undefined,
  objects: readonly { id: string; kind: string }[],
): void {
  const ops: Op[] = [];
  for (const o of objects) {
    if (o.kind !== 'table') continue;
    const t = tableOf(book, o.id);
    const boxes = cellBoxes(list, o.id);
    if (!t || !boxes.length) continue;
    const laid = new Map<number, number>();
    for (const b of boxes)
      if (b.rowSpan === 1) laid.set(b.row, Math.max(laid.get(b.row) ?? 0, slideBox(b).height));
    t.rows.forEach(([row, height], i) => {
      const need = laid.get(i);
      if (need !== undefined && need > height + 0.5)
        ops.push({ type: 'setRowHeight', table: o.id, row, height: Math.ceil(need * 10) / 10 });
    });
  }
  if (ops.length) {
    try {
      book.follow(ops);
    } catch {
      // Left as it is.
    }
  }
}
