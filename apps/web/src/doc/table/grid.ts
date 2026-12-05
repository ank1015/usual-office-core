import {
  bodyParagraphs,
  type DocBlock,
  type DocCell,
  type DocTable,
  type Paragraph,
} from '@usual-office/core';

export function readingOrder(blocks: readonly (DocBlock | Paragraph)[]) {
  return blocks.flatMap((block) =>
    'kind' in block && block.kind === 'table'
      ? block.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs))
      : bodyParagraphs([block]),
  );
}

export type CellPosition = {
  cell: DocCell;
  row: number;
  col: number;
  bottom: number;
  right: number;
};

export class TableGrid {
  readonly table: DocTable;
  readonly cells: CellPosition[] = [];
  readonly byId = new Map<string, CellPosition>();
  constructor(table: DocTable) {
    this.table = table;
    const occupied = table.columns.map(() => 0);
    for (const [r, row] of table.rows.entries()) {
      let col = 0;
      for (const cell of row.cells) {
        while ((occupied[col] ?? 0) > r) col++;
        const position = {
          row: r,
          col,
          cell,
          right: col + (cell.span ?? 1),
          bottom: r + (cell.rowSpan ?? 1),
        };
        this.cells.push(position);
        this.byId.set(cell.id, position);
        occupied.fill(position.bottom, col, position.right);
        col = position.right;
      }
    }
  }
  at(row: number, col: number) {
    return this.cells.find((p) => p.row <= row && row < p.bottom && p.col <= col && col < p.right);
  }
}

export type LocatedCell = { grid: TableGrid; position: CellPosition };

export function rectangle(first: CellPosition, last: CellPosition) {
  return {
    top: Math.min(first.row, last.row),
    left: Math.min(first.col, last.col),
    bottom: Math.max(first.bottom, last.bottom),
    right: Math.max(first.right, last.right),
  };
}
export function cellsBetween(grid: TableGrid, first: CellPosition, last: CellPosition) {
  const { top, left, bottom, right } = rectangle(first, last);
  return grid.cells.filter(
    (p) => p.row < bottom && p.bottom > top && p.col < right && p.right > left,
  );
}
