import { expect, test } from 'vitest';
import { Workbook, type Range } from '../../packages/core/src/sheets.ts';

const sheet = 'sheet-1';

const selection = (startRow: number, startCol: number, endRow: number, endCol: number): Range => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

test('[SHEETS-HOME-001] merge and center is one operation', () => {
  using book = Workbook.create();
  const range = selection(0, 0, 0, 2);
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: 'Title' });
  book.apply({ type: 'mergeAndCenter', sheet, range });
  expect(book.merges(sheet)).toEqual([range]);
  expect(book.format(sheet, 0, 0).horizontalAlign).toBe('center');
  expect(book.cells(sheet)[0]?.input).toBe('Title');
});

test('[SHEETS-HOME-001] Clear All removes notes, comments, contents and direct styles', () => {
  using book = Workbook.create();
  const range = selection(0, 0, 0, 0);
  book.apply({ type: 'setNote', sheet, row: 0, col: 0, text: 'Reminder' });
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '42' });
  book.apply({ type: 'setFormat', sheet, range, format: { bold: true } });
  book.apply({ type: 'addComment', sheet, row: 0, col: 0, id: 'c', author: 'A', text: 'C', at: 0 });
  book.apply({ type: 'clearSelection', sheet, ranges: [range], mode: 'all' });
  expect(book.notes(sheet)).toEqual([]);
  expect(book.comments(sheet)).toEqual([]);
  expect(book.cells(sheet)).toEqual([]);
  expect(book.format(sheet, 0, 0)).toEqual({});
});

test('[SHEETS-HOME-002] extended styles survive reopening', () => {
  using book = Workbook.create();
  const range = selection(0, 0, 0, 0);
  book.apply({
    type: 'setFormat',
    sheet,
    range,
    format: { indent: 2, doubleUnderline: true, baseline: 'superscript' },
  });
  using reopened = Workbook.fromJson(book.toJson());
  expect(reopened.format(sheet, 0, 0)).toEqual({
    indent: 2,
    doubleUnderline: true,
    baseline: 'superscript',
  });
});

test('[SHEETS-HOME-003] a saved highlight rule reacts to edits and clearing part of its range', () => {
  using book = Workbook.create();
  const range = selection(0, 0, 2, 0);
  book.apply({
    type: 'setConditionalRule',
    sheet,
    rule: {
      id: 'positive',
      ranges: [range],
      effect: {
        type: 'condition',
        condition: { type: 'greaterThan', value: 0 },
        format: { fillColor: '#99ff99' },
      },
    },
  });
  using reopened = Workbook.fromJson(book.toJson());
  reopened.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '3' });
  reopened.apply({ type: 'setCell', sheet, row: 2, col: 0, input: '1' });
  expect(reopened.conditionalFormats(sheet, range)).toEqual([
    { row: 0, col: 0, format: { fillColor: '#99ff99' } },
    { row: 2, col: 0, format: { fillColor: '#99ff99' } },
  ]);
  reopened.apply({ type: 'clearConditionalRules', sheet, ranges: [selection(0, 0, 0, 0)] });
  expect(reopened.conditionalFormats(sheet, range)).toEqual([
    { row: 2, col: 0, format: { fillColor: '#99ff99' } },
  ]);
  expect(reopened.format(sheet, 2, 0)).toEqual({});
});

test('[SHEETS-HOME-004] clearing filter criteria keeps the filter range', () => {
  using book = Workbook.create();
  const range = selection(0, 0, 3, 0);
  book.apply({ type: 'setFilter', sheet, range });
  book.apply({ type: 'setFilterCriteria', sheet, column: 0, criteria: { hiddenValues: [''] } });
  expect(book.filteredRows(sheet)).toEqual([1, 2, 3]);
  book.apply({ type: 'clearFilterCriteria', sheet });
  expect(book.filter(sheet)?.range).toEqual(range);
  expect(book.filteredRows(sheet)).toEqual([]);
});
