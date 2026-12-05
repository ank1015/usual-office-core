import { Workbook, type TableView } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';
import { CellFormats } from '../sheetData.ts';
import { resizeTableOps, totalRowOps } from './tableTotals.ts';

// SHEETS-RIBBON-008: the total and its generated formula move as one undoable change.
test('totals preserve adjacent data and their functions through resizing, hiding and undo', () => {
  using book = Workbook.create();
  const sheet = book.sheets()[0]?.id ?? '';
  const range = { startRow: 0, endRow: 2, startCol: 0, endCol: 1 };
  book.apply({ type: 'addTable', id: 't', sheet, name: 'Sales', range, hasHeader: true });
  for (const [row, input] of ['Units', '2', '6', 'keep'].entries())
    book.apply({ type: 'setCell', sheet, row, col: 1, input });
  const editor = () => ({
    sheet,
    view: { cells: book.cells(sheet), formats: new CellFormats(book.formatRegions(sheet)) },
  });
  const table = (): TableView => {
    const t = book.tables(sheet)[0];
    if (!t) throw Error('Missing table');
    return t;
  };
  const cell = (row: number) => book.cells(sheet).find((c) => c.col === 1 && c.row === row);
  const before = book.toJson();
  const show = book.apply(totalRowOps(editor(), table()));
  expect(cell(3)?.value).toEqual({ type: 'number', value: 8 });
  expect(cell(4)?.input).toBe('keep');
  book.apply(show.reverse);
  expect(book.toJson()).toBe(before);
  book.apply(totalRowOps(editor(), table()));
  book.apply({ type: 'setCell', sheet, row: 3, col: 1, input: '=SUBTOTAL(101,B2:B3)' });
  const visible = book.toJson();
  const resize = book.apply(resizeTableOps(editor(), table(), { ...range, endRow: 5 }));
  expect(cell(5)?.input).toBe('=SUBTOTAL(101,B2:B5)');
  book.apply(resize.reverse);
  expect(book.toJson()).toBe(visible);
  book.apply(totalRowOps(editor(), table()));
  expect(cell(3)?.input).toBe('keep');
  book.apply(totalRowOps(editor(), table()));
  expect(cell(3)?.input).toBe('=SUBTOTAL(101,B2:B3)');
  expect(cell(3)?.value).toEqual({ type: 'number', value: 4 });
  book.apply(totalRowOps(editor(), table()));
  book.apply(resizeTableOps(editor(), table(), { ...range, endRow: 4 }));
  book.apply(totalRowOps(editor(), table()));
  expect(cell(5)?.input).toBe('=SUBTOTAL(101,B2:B5)');
  book.apply({ type: 'setCell', sheet, row: 5, col: 1, input: '=SUBTOTAL(9,A2:A3)' });
  book.apply(resizeTableOps(editor(), table(), { ...range, endRow: 6 }));
  expect(cell(6)?.input).toBe('=SUBTOTAL(9,A2:A3)');
});
