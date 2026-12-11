import {
  type DocBlock,
  type DocCell,
  type DocTable,
  type Paragraph,
} from '@usual-office/core/docs';

export function cellBlocks(cell: DocCell): DocBlock[] {
  return cell.paragraphs.flatMap((p): DocBlock[] => [
    ...(cell.tablesBefore?.[p.id] ?? []).map((t) => ({ ...t, kind: 'table' as const })),
    { ...p, kind: 'paragraph' },
  ]);
}

// Preserve Paragraph object identity for unchanged DocBlocks returned by `editorView()` so
// `ParagraphPieces` O(1) identity checks and per-paragraph `WeakMap` caches hit on every edit.
// Shared by every editor on the page: kept by block, which is content.
const strippedParagraphs = new WeakMap<object, Paragraph>();
function paragraphOfBlock(block: DocBlock | Paragraph): Paragraph | undefined {
  if (!('kind' in block)) return block;
  if (block.kind !== 'paragraph') return undefined;
  let paragraph = strippedParagraphs.get(block);
  if (paragraph === undefined) {
    const { kind: _kind, ...rest } = block;
    paragraph = rest;
    strippedParagraphs.set(block, paragraph);
  }
  return paragraph;
}

export function readingOrder(blocks: readonly (DocBlock | Paragraph)[]): Paragraph[] {
  const out: Paragraph[] = [];
  const visitCell = (cell: DocCell) => {
    for (const p of cell.paragraphs) {
      for (const nested of cell.tablesBefore?.[p.id] ?? []) visitTable(nested);
      out.push(p);
    }
  };
  const visitTable = (table: DocTable) => {
    for (const row of table.rows) for (const cell of row.cells) visitCell(cell);
  };
  for (const block of blocks) {
    if ('kind' in block) {
      if (block.kind === 'table') visitTable(block);
      else {
        const p = paragraphOfBlock(block);
        if (p) out.push(p);
      }
    } else {
      out.push(block);
    }
  }
  return out;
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
  return cellsInBounds(grid, rectangle(first, last));
}
export function cellsInBounds(
  grid: TableGrid,
  { top, left, bottom, right }: ReturnType<typeof rectangle>,
) {
  return grid.cells.filter(
    (p) => p.row < bottom && p.bottom > top && p.col < right && p.right > left,
  );
}
