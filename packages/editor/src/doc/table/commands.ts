import type { DocCell, DocCellChanges, DocRow, DocTable } from '@usual-office/core/docs';
import { splitGrid } from './split.ts';
import { insertBlocks, removeTable } from './blocks.ts';
import type { Edit } from '../edits.ts';
import { caretAt, type DocIndex, type DocSelection, lengthOf, marksAt } from '../model.ts';
import { cellsInBounds, type CellPosition, rectangle, type TableGrid } from './grid.ts';

export type TableCommand = (
  index: DocIndex,
  selection: DocSelection,
  documentId: string,
) => Edit | undefined;
const id = () => crypto.randomUUID();
const emptyCell = (): DocCell => ({ id: id(), paragraphs: [{ id: id(), style: 'Normal' }] });
const emptyRow = (columns: number): DocRow => ({
  id: id(),
  cells: Array.from({ length: columns }, emptyCell),
});

export function cellCaret(cell: DocCell | undefined, end = false) {
  const p = end ? cell?.paragraphs.at(-1) : cell?.paragraphs[0];
  if (!p) throw new Error('A table cell must contain a paragraph.');
  return caretAt({ paragraph: p.id, at: end ? lengthOf(p) : 0 });
}

export const insertTable =
  (columns: number, rows: number): TableCommand =>
  (index, selection) => {
    const { width, margins } = index.doc.page;
    const parent = index.cells.get(selection.focus.paragraph);
    const available = parent
      ? parent.grid.table.columns
          .slice(parent.position.col, parent.position.right)
          .reduce((a, b) => a + b, 0) - 10.8
      : width - margins.left - margins.right;
    const table: DocTable = {
      id: id(),
      style: 'Table Grid',
      columns: Array<number>(columns).fill(Math.max(1, available / columns)),
      rows: Array.from({ length: rows }, () => emptyRow(columns)),
    };
    const ops = insertBlocks(index, selection, [{ kind: 'table', ...table }]);
    if (!ops) return;
    return {
      ops,
      selection: cellCaret(table.rows[0]?.cells[0]),
    };
  };

export function cellSelection(first: DocCell | undefined, last: DocCell | undefined): DocSelection {
  return { anchor: cellCaret(first).focus, focus: cellCaret(last, true).focus, cells: true };
}

export function selectedTable(index: DocIndex, selection: DocSelection) {
  const here = index.cells.get(selection.anchor.paragraph);
  const there = index.cells.get(selection.focus.paragraph);
  if (!here || here.grid !== there?.grid || (!selection.cells && here.position === there.position))
    return;
  const range = tableSelection(index, selection);
  return range &&
    range.bounds.left === 0 &&
    range.bounds.top === 0 &&
    range.bounds.right === here.grid.table.columns.length &&
    range.bounds.bottom === here.grid.table.rows.length
    ? here.grid.table.id
    : undefined;
}

export function tableSelection(index: DocIndex, selection: DocSelection) {
  const focus = index.cells.get(selection.focus.paragraph);
  if (!focus) return;
  const anchor = index.cells.get(selection.anchor.paragraph);
  const first = anchor?.grid === focus.grid ? anchor.position : focus.position;
  const last = focus.position;
  const bounds = rectangle(first, last);
  const band = selection.band;
  if (band?.table === focus.grid.table.id) {
    if (band.axis === 'Row') {
      bounds.top = band.at;
      bounds.bottom = band.at + 1;
    } else {
      bounds.left = band.at;
      bounds.right = band.at + 1;
    }
  }
  return {
    grid: focus.grid,
    first,
    last,
    bounds,
    cells: cellsInBounds(focus.grid, bounds),
  };
}
type Selected = NonNullable<ReturnType<typeof tableSelection>>;
type Context = Selected & {
  index: DocIndex;
  documentId: string;
  selection: DocSelection;
  table: DocTable;
};
function inTable(run: (ctx: Context) => Edit | undefined): TableCommand {
  return (index, selection, documentId) => {
    const selected = tableSelection(index, selection);
    if (selected)
      return run({ ...selected, index, selection, documentId, table: selected.grid.table });
  };
}
export const tableStyle = (style: string) =>
  updateTable((table) => {
    const { wordStyle: _imported, ...rest } = table;
    return { ...rest, style };
  });
export const cellSettings = (
  settings: DocCellChanges | ((p: CellPosition, bounds: Selected['bounds']) => DocCellChanges),
) =>
  inTable(({ cells, bounds, selection }) => ({
    ops: cells.map((p) => ({
      type: 'setTableCell',
      cell: p.cell.id,
      settings: typeof settings === 'function' ? settings(p, bounds) : settings,
    })),
    selection,
  }));

export function addRow(grid: TableGrid, at: number, col: number): Edit {
  const covered = grid.cells.filter((p) => p.row < at && p.bottom > at);
  const row: DocRow = { id: id(), cells: [] };
  const height = grid.table.rows[Math.max(0, at - 1)]?.height;
  if (height !== undefined) row.height = height;
  let next: DocCell | undefined;
  for (let c = 0; c < grid.table.columns.length; c++) {
    const cell = covered.find((p) => p.col <= c && p.right > c)?.cell;
    const prior = grid.at(Math.max(0, at - 1), c);
    const source = prior?.cell;
    const previous = source?.paragraphs.at(-1);
    const added = cell ?? emptyCell();
    if (!cell && source && previous) {
      const {
        runs: _runs,
        id: _id,
        label: _label,
        inserted: _inserted,
        joined: _joined,
        ...paragraph
      } = previous;
      const { link: _link, ...marks } = marksAt(previous, lengthOf(previous));
      Object.assign(added, {
        shading: source.shading,
        borders: source.borders,
        vAlign: source.vAlign,
        textFormat: previous.runs?.length ? marks : source.textFormat,
      });
      added.paragraphs = [{ ...paragraph, id: id() }];
    }
    if (!cell) row.cells.push(added);
    if (!cell && prior && at === grid.table.rows.length && prior.right > c + 1) {
      added.span = prior.right - c;
      if (c <= col && col < prior.right) next = added;
      c = prior.right - 1;
    } else if (c === col) next = added;
  }
  return {
    ops: [{ type: 'insertTableRows', table: grid.table.id, at, rows: [row] }],
    selection: cellCaret(next),
  };
}
export const insertBand = (side: 'Above' | 'Below' | 'Left' | 'Right') =>
  inTable(({ grid, table, bounds, last }) => {
    if (side === 'Above' || side === 'Below')
      return addRow(grid, side === 'Above' ? bounds.top : bounds.bottom, last.col);
    const at = side === 'Left' ? bounds.left : bounds.right;
    // Existing horizontal spans grow over the inserted column. Their rows take no new cell.
    const covered = new Set<number>();
    for (const p of grid.cells) {
      if (p.col < at && at < p.right) {
        for (let row = p.row; row < p.bottom; row++) covered.add(row);
      }
    }
    const cells = table.rows.map((_, row) => (covered.has(row) ? [] : [emptyCell()]));
    const width = table.columns[last.col];
    if (width === undefined) return;
    const columns = [...table.columns];
    columns.splice(at, 0, width);
    const total = table.columns.reduce((a, b) => a + b, 0);
    return {
      ops: [
        { type: 'insertTableColumns', table: table.id, at, widths: [width], cells },
        {
          type: 'setTable',
          table: table.id,
          settings: { columns: columns.map((w) => (w * total) / (total + width)) },
        },
      ],
      selection: cellCaret(cells[last.row]?.[0] ?? last.cell),
    };
  });

export const deleteBand = (what: 'Columns' | 'Rows' | 'Table') =>
  inTable(({ index, grid, table, bounds, selection, cells }) => {
    const { top, left } = bounds;
    const whole = selectedTable(index, selection) === table.id;
    const one = cells.length === 1 && !whole;
    const right = one ? left + 1 : bounds.right,
      bottom = one ? top + 1 : bounds.bottom;
    if (
      what === 'Table' ||
      (what === 'Columns'
        ? right - left === table.columns.length
        : bottom - top === table.rows.length)
    ) {
      if (
        what !== 'Table' &&
        !whole &&
        cells.some((p) => (p.right - p.col) * (p.bottom - p.row) > 1)
      )
        return;
      return removeTable(index, table.id);
    }
    if (what === 'Rows') {
      const next = grid.at(bottom < table.rows.length ? bottom : top - 1, left);
      return {
        ops: [
          {
            type: 'removeTableRows',
            table: table.id,
            rows: table.rows.slice(top, bottom).map((r) => r.id),
          },
        ],
        selection: cellCaret(next?.cell),
      };
    }
    const next = grid.at(top, right < table.columns.length ? right : left - 1);
    return {
      ops: [{ type: 'removeTableColumns', table: table.id, at: left, count: right - left }],
      selection: cellCaret(next?.cell),
    };
  });

export function canMerge({ cells, bounds }: Selected) {
  return (
    cells.length > 1 &&
    cells.every(
      (p) =>
        p.row >= bounds.top &&
        p.col >= bounds.left &&
        p.bottom <= bounds.bottom &&
        p.right <= bounds.right,
    )
  );
}
export const mergeCells = inTable((ctx) => {
  if (!canMerge(ctx)) return;
  const { table, cells, first, last } = ctx;
  return {
    ops: [{ type: 'mergeTableCells', table: table.id, from: first.cell.id, to: last.cell.id }],
    selection: cellCaret(cells[0]?.cell),
  };
});
export const splitCells = (columns: number, rows: number, merge: boolean) =>
  inTable(({ grid, cells }) => {
    if (![columns, rows].every((n) => Number.isInteger(n) && n > 0) || columns > 63 || rows > 100)
      return;
    return {
      ops: [{ type: 'restoreDocTable', table: splitGrid(grid, cells, columns, rows, merge) }],
      selection: cellCaret(cells[0]?.cell),
    };
  });
export const repeatHeaders = inTable(({ table, bounds, selection }) => {
  const enable = !table.rows.slice(0, bounds.bottom).every((r) => r.header);
  // Header flags are row properties. The engine's table replacement preserves the row and cell IDs.
  const rows = table.rows.map((row, i) => ({
    ...row,
    header: enable ? i < bounds.bottom || !!row.header : i < bounds.top && !!row.header,
  }));
  return { ops: [{ type: 'restoreDocTable', table: { ...table, rows } }], selection };
});

export const updateTable = (change: (table: DocTable, ctx: Context) => DocTable) =>
  inTable((ctx) => ({
    ops: [{ type: 'restoreDocTable', table: change(ctx.table, ctx) }],
    selection: ctx.selection,
  }));

export const setDimension = (axis: 'Height' | 'Width', points: number) =>
  updateTable((table, { bounds }) =>
    axis === 'Height'
      ? {
          ...table,
          rows: table.rows.map((r, i) =>
            i >= bounds.top && i < bounds.bottom ? { ...r, height: points } : r,
          ),
        }
      : {
          ...table,
          columns: table.columns.map((w, i) =>
            i >= bounds.left && i < bounds.right ? points / (bounds.right - bounds.left) : w,
          ),
        },
  );

export const distribute = (axis: 'Rows' | 'Columns', measured?: ReadonlyMap<string, number>) =>
  updateTable((table, { bounds, cells }) => {
    const all = cells.length === 1;
    if (axis === 'Columns') {
      const left = all ? 0 : bounds.left,
        right = all ? table.columns.length : bounds.right;
      const width = table.columns.slice(left, right).reduce((a, b) => a + b, 0) / (right - left);
      return {
        ...table,
        columns: table.columns.map((w, i) => (i >= left && i < right ? width : w)),
      };
    }
    const top = all ? 0 : bounds.top,
      bottom = all ? table.rows.length : bounds.bottom;
    const height =
      table.rows
        .slice(top, bottom)
        .reduce((sum, row) => sum + (measured?.get(row.id) ?? row.height ?? 15), 0) /
      (bottom - top);
    return {
      ...table,
      rows: table.rows.map((row, i) => (i >= top && i < bottom ? { ...row, height } : row)),
    };
  });

export const alignCells = (
  vAlign: NonNullable<DocCell['vAlign']>,
  align: 'left' | 'center' | 'right',
) =>
  inTable(({ cells, selection }) => ({
    ops: cells.flatMap(({ cell }): import('@usual-office/core/docs').Op[] => [
      { type: 'setTableCell', cell: cell.id, settings: { vAlign } },
      ...cell.paragraphs.map((p) => ({
        type: 'setParagraph' as const,
        paragraph: p.id,
        settings: { align },
      })),
    ]),
    selection,
  }));

export const fitTable = (mode: 'Contents' | 'Window' | 'Fixed') =>
  updateTable((table, { index }) => {
    if (mode !== 'Window') return { ...table, autoFit: mode === 'Contents' };
    const { page } = index.doc;
    const parent = index.parents.get(table.id);
    const width = parent
      ? parent.grid.table.columns
          .slice(parent.position.col, parent.position.right)
          .reduce((a, b) => a + b, 0) - 10.8
      : page.width - page.margins.left - page.margins.right;
    const total = table.columns.reduce((a, b) => a + b, 0);
    return {
      ...table,
      autoFit: false,
      columns: table.columns.map((w) => (w * Math.max(1, width)) / total),
    };
  });

export function selectBand(
  grid: TableGrid,
  p: CellPosition,
  what: 'Cell' | 'Column' | 'Row' | 'Table',
) {
  const across = what === 'Row' || what === 'Table',
    down = what === 'Column' || what === 'Table';
  const result = cellSelection(
    grid.at(down ? 0 : p.row, across ? 0 : p.col)?.cell,
    grid.at(
      down ? grid.table.rows.length - 1 : p.row,
      across ? grid.table.columns.length - 1 : p.col,
    )?.cell,
  );
  if (what === 'Row' || what === 'Column')
    result.band = { table: grid.table.id, axis: what, at: what === 'Row' ? p.row : p.col };
  return result;
}
