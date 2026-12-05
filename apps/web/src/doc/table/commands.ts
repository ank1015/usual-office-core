import type { DocCell, DocCellChanges, DocRow, DocTable } from '@usual-office/core';
import { insertBlocks, removeTable } from './blocks.ts';
import type { Edit } from '../edits.ts';
import { caretAt, type DocIndex, type DocSelection, lengthOf } from '../model.ts';
import { cellsBetween, type CellPosition, rectangle, type TableGrid } from './grid.ts';

export type TableCommand = (
  index: DocIndex,
  selection: DocSelection,
  sheet: string,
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
  (index, selection, sheet) => {
    const { width, margins } = index.doc.page;
    const table: DocTable = {
      id: id(),
      style: 'Table Grid',
      columns: Array<number>(columns).fill((width - margins.left - margins.right) / columns),
      rows: Array.from({ length: rows }, () => emptyRow(columns)),
    };
    const ops = insertBlocks(index, selection, sheet, [{ kind: 'table', ...table }]);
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
  const cells = cellsBetween(here.grid, here.position, there.position);
  return cells.length === here.grid.cells.length ? here.grid.table.id : undefined;
}

export function tableSelection(index: DocIndex, selection: DocSelection) {
  const focus = index.cells.get(selection.focus.paragraph);
  if (!focus) return;
  const anchor = index.cells.get(selection.anchor.paragraph);
  const first = anchor?.grid === focus.grid ? anchor.position : focus.position;
  const last = focus.position;
  return {
    grid: focus.grid,
    first,
    last,
    bounds: rectangle(first, last),
    cells: cellsBetween(focus.grid, first, last),
  };
}
type Selected = NonNullable<ReturnType<typeof tableSelection>>;
type Context = Selected & {
  index: DocIndex;
  sheet: string;
  selection: DocSelection;
  table: DocTable;
};
function inTable(run: (ctx: Context) => Edit | undefined): TableCommand {
  return (index, selection, sheet) => {
    const selected = tableSelection(index, selection);
    if (selected) return run({ ...selected, index, selection, sheet, table: selected.grid.table });
  };
}
export const tableStyle = (style: string) =>
  inTable(({ sheet, selection, table }) => ({
    ops: [{ type: 'setTable', sheet, table: table.id, settings: { style } }],
    selection,
  }));
export const cellSettings = (
  settings: DocCellChanges | ((p: CellPosition, bounds: Selected['bounds']) => DocCellChanges),
) =>
  inTable(({ cells, bounds, sheet, selection }) => ({
    ops: cells.map((p) => ({
      type: 'setTableCell',
      sheet,
      cell: p.cell.id,
      settings: typeof settings === 'function' ? settings(p, bounds) : settings,
    })),
    selection,
  }));

export function addRow(grid: TableGrid, at: number, sheet: string, col: number): Edit {
  const covered = grid.cells.filter((p) => p.row < at && p.bottom > at);
  const row: DocRow = { id: id(), cells: [] };
  let next: DocCell | undefined;
  for (let c = 0; c < grid.table.columns.length; c++) {
    const cell = covered.find((p) => p.col <= c && p.right > c)?.cell;
    const added = cell ?? emptyCell();
    if (!cell) row.cells.push(added);
    if (c === col) next = added;
  }
  return {
    ops: [{ type: 'insertTableRows', sheet, table: grid.table.id, at, rows: [row] }],
    selection: cellCaret(next),
  };
}
export const insertBand = (side: 'Above' | 'Below' | 'Left' | 'Right') =>
  inTable(({ grid, table, sheet, bounds, last }) => {
    if (side === 'Above' || side === 'Below')
      return addRow(grid, side === 'Above' ? bounds.top : bounds.bottom, sheet, last.col);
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
        { type: 'insertTableColumns', sheet, table: table.id, at, widths: [width], cells },
        {
          type: 'setTable',
          sheet,
          table: table.id,
          settings: { columns: columns.map((w) => (w * total) / (total + width)) },
        },
      ],
      selection: cellCaret(cells[last.row]?.[0] ?? last.cell),
    };
  });

export const deleteBand = (what: 'Columns' | 'Rows' | 'Table') =>
  inTable(({ index, sheet, grid, table, bounds }) => {
    const { top, bottom, left, right } = bounds;
    if (
      what === 'Table' ||
      (what === 'Columns'
        ? right - left === table.columns.length
        : bottom - top === table.rows.length)
    ) {
      return removeTable(index, sheet, table.id);
    }
    if (what === 'Rows') {
      const next = grid.at(bottom < table.rows.length ? bottom : top - 1, left);
      return {
        ops: [
          {
            type: 'removeTableRows',
            sheet,
            table: table.id,
            rows: table.rows.slice(top, bottom).map((r) => r.id),
          },
        ],
        selection: cellCaret(next?.cell),
      };
    }
    const next = grid.at(top, right < table.columns.length ? right : left - 1);
    return {
      ops: [{ type: 'removeTableColumns', sheet, table: table.id, at: left, count: right - left }],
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
  const { sheet, table, cells, first, last } = ctx;
  return {
    ops: [
      { type: 'mergeTableCells', sheet, table: table.id, from: first.cell.id, to: last.cell.id },
    ],
    selection: cellCaret(cells[0]?.cell),
  };
});
export const splitCells = inTable(({ sheet, last }) => {
  const cell = last.cell;
  const count = (cell.span ?? 1) * (cell.rowSpan ?? 1) - 1;
  if (count === 0) return;
  return {
    ops: [
      {
        type: 'splitTableCell',
        sheet,
        cell: cell.id,
        ids: Array.from({ length: count }, () => ({ cell: id(), paragraph: id() })),
      },
    ],
    selection: cellCaret(cell),
  };
});
export const repeatHeaders = inTable(({ sheet, table, bounds, selection }) => {
  const enable = !table.rows.slice(0, bounds.bottom).every((r) => r.header);
  // Header flags are row properties. The engine's table replacement preserves the row and cell IDs.
  const rows = table.rows.map((row, i) => ({
    ...row,
    header: enable ? i < bounds.bottom || !!row.header : i < bounds.top && !!row.header,
  }));
  return { ops: [{ type: 'restoreDocTable', sheet, table: { ...table, rows } }], selection };
});
