import { expect, test } from 'vitest';
import { Workbook } from '@usual-office/core/sheets';

test('Excel bytes and worksheet views cross the JavaScript boundary', () => {
  using book = Workbook.create();
  const id = 'sheet-1';
  book.apply([
    { type: 'setWorksheetView', sheet: id, view: { gridlines: false, zoom: 145 } },
    { type: 'setCell', sheet: id, row: 0, col: 0, input: '=6*7' },
  ]);
  const { bytes, leftOut } = book.toXlsx();
  expect(bytes).toBeInstanceOf(Uint8Array);
  expect(leftOut).toEqual([]);
  const result = Workbook.readXlsx(bytes, 'incoming-');
  expect(result.leftOut).toEqual([]);
  using decoded = Workbook.fromJson(result.content);
  expect(decoded.layout('incoming-sheet-1').view).toEqual({ gridlines: false, zoom: 145 });
  expect(decoded.cells('incoming-sheet-1')[0]?.display).toBe('42');
  expect(JSON.parse(result.content).version).toBe(2);
});
