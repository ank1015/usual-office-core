import { type Op, Workbook } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { calculatedColumn, growTables } from './tableActions.ts';

const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

test('typing under a table grows it as the workbook has it now, change after change', () => {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  const type = (row: number, col: number, input: string): Op => ({
    type: 'setCell',
    sheet,
    row,
    col,
    input,
  });
  [
    ['Name', 'Amount', 'Double'],
    ['a', '1', ''],
  ].forEach((cells, row) =>
    cells.forEach((input, col) => input && workbook.apply(type(row, col, input))),
  );
  workbook.apply({
    type: 'addTable',
    sheet,
    id: 't1',
    range: range(0, 0, 1, 2),
    name: 'Sales',
    hasHeader: true,
  });
  // Two entries one after the other, with nothing drawn between them: each grows the table
  // from where the one before left it.
  for (const row of [2, 3]) {
    const ops = growTables(workbook, [type(row, 0, `n${row}`)]);
    expect(ops).toContainEqual({ type: 'resizeTable', table: 't1', range: range(0, 0, row, 2) });
    workbook.apply(ops);
  }
  // A formula typed in the grown table's empty column fills the rows it has now.
  const formula = '=[@Amount]*2';
  expect(
    calculatedColumn(workbook, { type: 'setCell', sheet, row: 1, col: 2, input: formula }),
  ).toEqual([2, 3].map((row) => type(row, 2, formula)));
});
