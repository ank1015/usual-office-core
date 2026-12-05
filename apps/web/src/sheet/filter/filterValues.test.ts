import { Workbook } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { CellFormats, SHEET_ROWS } from '../sheetData.ts';
import { columnColors, columnValues, dateParts, dateTree } from './filterValues.ts';

test('a filter over a whole column lists its values and (Blanks), by its cells', () => {
  using workbook = Workbook.create();
  const sheet = workbook.sheets()[0]?.id ?? '';
  ['Head', 'x', 'y', '', 'x'].forEach((input, row) => {
    if (input !== '') workbook.apply({ type: 'setCell', sheet, row, col: 0, input });
  });
  const column = { startRow: 0, startCol: 0, endRow: SHEET_ROWS - 1, endCol: 0 };
  workbook.apply({ type: 'setFilter', sheet, range: column });
  workbook.apply({
    type: 'setFilterCriteria',
    sheet,
    column: 0,
    criteria: { hiddenValues: ['y'] },
  });
  workbook.apply({
    type: 'setFormat',
    sheet,
    range: { ...column, startRow: 1, endRow: 2 },
    format: { fillColor: '#FF0000' },
  });
  const filter = workbook.filter(sheet);
  if (filter === null) throw new Error('No filter');
  const formats = new CellFormats(workbook.formatRegions(sheet));
  const values = columnValues(workbook, sheet, filter, 0, workbook.cells(sheet), formats);
  expect(values.map(({ text, shown }) => [text, shown])).toEqual([
    ['x', true],
    ['y', false],
    ['', true],
  ]);
  expect(columnColors(filter, 0, formats, 'fill')).toEqual({ colors: ['#ff0000'], none: true });
});

test('dates are read from their serial numbers as Excel counts them', () => {
  expect(dateParts(1)).toEqual({ year: 1900, month: 1, day: 1 });
  expect(dateParts(60)).toEqual({ year: 1900, month: 2, day: 29 });
  expect(dateParts(61)).toEqual({ year: 1900, month: 3, day: 1 });
  expect(dateParts(45292)).toEqual({ year: 2024, month: 1, day: 1 });
  // A time of day is in its date.
  expect(dateParts(45292.75)).toEqual({ year: 2024, month: 1, day: 1 });
});

const date = (serial: number, text: string) => ({
  text,
  value: { type: 'number' as const, value: serial },
  kind: 'date' as const,
  shown: true,
});

test('a date column’s values group by year, month and day; the rest come after', () => {
  const values = [
    date(45292, '1/1/2024'),
    date(45292.5, '1/1/2024 12:00'),
    date(45323, '2/1/2024'),
    date(44927, '1/1/2023'),
    {
      text: 'n/a',
      value: { type: 'text' as const, value: 'n/a' },
      kind: 'text' as const,
      shown: true,
    },
    { text: '', value: undefined, kind: undefined, shown: true },
  ];
  const { years, rest } = dateTree(values);
  expect(years.map((y) => y.year)).toEqual([2023, 2024]);
  expect(years[1]?.months.map((m) => m.month)).toEqual([1, 2]);
  expect(years[1]?.months[0]?.days[0]?.values.map((v) => v.text)).toEqual([
    '1/1/2024',
    '1/1/2024 12:00',
  ]);
  expect(rest.map((v) => v.text)).toEqual(['n/a', '']);
});
