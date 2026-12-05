import { expect, test } from 'vitest';

import { Workbook, type CellChange, type SummaryItem } from '@usual-office/core/sheets';

const sheet = 'sheet-1';

test('a change is applied and said: its cells from what to what, the rest in words', () => {
  using book = Workbook.create();
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '2' });
  const { applied, summary } = book.applySummarized([
    { type: 'setCell', sheet, row: 0, col: 0, input: '=1+2' },
    {
      type: 'merge',
      sheet,
      range: { startRow: 1, startCol: 1, endRow: 9, endCol: 10 },
      how: 'all',
    },
  ]);
  expect(applied.reverse).toHaveLength(1);
  const cell: CellChange = {
    address: 'A1',
    before: { input: '2', display: '2' },
    after: { input: '=1+2', display: '3' },
  };
  const items: SummaryItem[] = [
    { kind: 'cells', sheet, sheetName: 'Sheet1', range: 'A1', count: 1, cells: [cell] },
    { kind: 'other', sheet, sheetName: 'Sheet1', text: 'Merged Sheet1 B2:K10' },
  ];
  expect(summary.items).toEqual(items);
  expect(summary.touched).toEqual([
    { sheet, range: { startRow: 0, startCol: 0, endRow: 0, endCol: 0 } },
    { sheet, range: { startRow: 1, startCol: 1, endRow: 9, endCol: 10 } },
  ]);
  expect(summary.undo).toBe(false);
  expect(summary.restore).toBe(false);
  // Its undo says it is one.
  const undone = book.applySummarized(applied.reverse, true);
  expect(undone.summary.undo).toBe(true);
  expect(book.cells(sheet)[0]?.input).toBe('2');
});
