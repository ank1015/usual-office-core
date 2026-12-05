import type { DocCell, DocRow, DocTable, Paragraph } from '@usual-office/core';

export function newCell(paragraphs: Omit<Paragraph, 'id'>[], newId: () => string): DocCell {
  return { id: newId(), paragraphs: paragraphs.map((p) => ({ ...p, id: newId() })) };
}

export function emptyCells(count: number, newId: () => string): DocCell[] {
  return Array.from({ length: count }, () => newCell([{ style: 'Normal' }], newId));
}

/** Each cell's top-left corner. The engine's rows omit slots covered by a span. */
export function placedCells(table: DocTable) {
  const bottom = table.columns.map(() => 0);
  return table.rows.flatMap((row, r) => {
    let c = 0;
    return row.cells.map((cell) => {
      while ((bottom[c] ?? 0) > r) c++;
      const col = c;
      c += cell.span ?? 1;
      bottom.fill(r + (cell.rowSpan ?? 1), col, c);
      return { cell, row: r, col };
    });
  });
}

export function tableGrid<T>(
  table: DocTable,
  empty: T,
  value: (cell: DocCell, col: number, row: number) => T,
) {
  const rows = table.rows.map(() => table.columns.map(() => empty));
  for (const { cell, row, col } of placedCells(table)) {
    const line = rows[row];
    if (line !== undefined) line[col] = value(cell, col, row);
  }
  return rows;
}

/** New cells fill only the slots that the engine will not extend a span across. */
export function newTableRows(
  table: DocTable,
  at: number,
  count: number,
  newId: () => string,
): DocRow[] {
  const covered = placedCells(table)
    .filter(({ row, cell }) => row < at && row + (cell.rowSpan ?? 1) > at)
    .reduce((sum, { cell }) => sum + (cell.span ?? 1), 0);
  return Array.from({ length: count }, () => ({
    id: newId(),
    cells: emptyCells(table.columns.length - covered, newId),
  }));
}

export function newTableColumns(table: DocTable, at: number, count: number, newId: () => string) {
  const covered = table.rows.map(() => false);
  for (const { cell, row, col } of placedCells(table)) {
    if (col < at && col + (cell.span ?? 1) > at) covered.fill(true, row, row + (cell.rowSpan ?? 1));
  }
  return covered.map((span) => emptyCells(span ? 0 : count, newId));
}
