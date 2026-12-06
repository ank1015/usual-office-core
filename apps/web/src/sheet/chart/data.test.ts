import { type SheetInfo, Workbook } from '@usual-office/core/sheets';
import { expect, test } from 'vitest';

import { CellFormats } from '../sheetData.ts';
import {
  cutOf,
  dataRange,
  guess,
  newChartSpec,
  parseRange,
  rangeText,
  recut,
  type SheetCells,
  specRange,
} from './data.ts';

const sheet = 'sheet-1';
const range = (startRow: number, startCol: number, endRow: number, endCol: number) => ({
  startRow,
  startCol,
  endRow,
  endCol,
});

function cells(rows: string[][], at = { row: 0, col: 0 }): SheetCells {
  using workbook = Workbook.create();
  rows.forEach((inputs, r) =>
    inputs.forEach((input, c) => {
      if (input !== '')
        workbook.apply({ type: 'setCell', sheet, row: at.row + r, col: at.col + c, input });
    }),
  );
  const formats = new CellFormats(workbook.formatRegions(sheet));
  const layout = workbook.layout(sheet);
  return {
    sheet,
    cells: workbook.cells(sheet),
    rowCount: layout.rowCount,
    columnCount: layout.columnCount,
    numberFormat: (row, col) => formats.at(row, col)?.numberFormat,
  };
}

const size = () => ({ rows: 1000, columns: 26 });

const sales = [
  ['Month', 'Sales', 'Costs'],
  ['Jan', '10', '4'],
  ['Feb', '20', '8'],
  ['Mar', '15', '6'],
];

test('one cell selected finds the block of data around it', () => {
  const data = cells(sales, { row: 2, col: 1 });
  expect(dataRange(range(3, 2, 3, 2), data)).toEqual(range(2, 1, 5, 3));
  // A whole column is trimmed to its filled cells.
  expect(dataRange(range(0, 1, 999, 1), data)).toEqual(range(2, 1, 5, 1));
  expect(dataRange(range(20, 20, 20, 20), data)).toBeUndefined();
});

test('labels in the first column and a header row make a column chart of the rest', () => {
  const data = cells(sales);
  expect(guess(range(0, 0, 3, 2), data)).toEqual({
    cut: { byColumns: true, header: true, labels: true },
    kind: 'column',
  });
  expect(newChartSpec(range(0, 0, 3, 2), data)).toEqual({
    kind: 'column',
    labels: { sheet, range: range(0, 0, 3, 0) },
    series: [
      { range: { sheet, range: range(0, 1, 3, 1) } },
      { range: { sheet, range: range(0, 2, 3, 2) } },
    ],
    header: true,
  });
});

test('dates as labels make a line chart; two columns of numbers a scatter chart', () => {
  const dated = cells([
    ['Day', 'Visits'],
    ['2027-01-01', '5'],
    ['2027-01-02', '7'],
  ]);
  expect(guess(range(0, 0, 2, 1), dated).kind).toBe('line');
  const numbers = cells([
    ['1', '5'],
    ['2', '7'],
    ['4', '9'],
  ]);
  expect(guess(range(0, 0, 2, 1), numbers)).toEqual({
    cut: { byColumns: true, header: false, labels: true },
    kind: 'scatter',
  });
  const one = cells([['5'], ['7']]);
  expect(guess(range(0, 0, 1, 0), one)).toEqual({
    cut: { byColumns: true, header: false, labels: false },
    kind: 'column',
  });
});

test('data wider than high is cut into rows', () => {
  const data = cells([
    ['', 'Q1', 'Q2', 'Q3', 'Q4'],
    ['North', '5', '6', '7', '8'],
  ]);
  const spec = newChartSpec(range(0, 0, 1, 4), data);
  expect(spec.labels).toEqual({ sheet, range: range(0, 0, 0, 4) });
  expect(spec.series).toEqual([{ range: { sheet, range: range(1, 0, 1, 4) } }]);
  expect(spec.header).toBe(true);
  expect(cutOf(spec)).toEqual({ byColumns: false, header: true, labels: true });
});

test('a spec is cut again a new way, keeping its series colours', () => {
  const spec = newChartSpec(range(0, 0, 3, 2), cells(sales));
  const [first] = spec.series;
  if (first) first.color = '#ff0000';
  const whole = specRange(spec);
  expect(whole).toEqual({ sheet, range: range(0, 0, 3, 2) });
  if (whole === undefined) return;
  const switched = recut(spec, whole, { byColumns: false, header: true, labels: true });
  expect(switched.labels).toEqual({ sheet, range: range(0, 0, 0, 2) });
  expect(switched.series.map((s) => s.range.range)).toEqual([
    range(1, 0, 1, 2),
    range(2, 0, 2, 2),
    range(3, 0, 3, 2),
  ]);
  expect(switched.series[0]?.color).toBe('#ff0000');
  const unlabelled = recut(spec, whole, { byColumns: true, header: true, labels: false });
  expect(unlabelled.labels).toBeUndefined();
  expect(unlabelled.series).toHaveLength(3);
});

test('ranges are written and read as people type them', () => {
  const sheets: SheetInfo[] = [
    { id: sheet, name: 'Sheet1', color: null, hidden: false },
    { id: 'sheet-2', name: 'My data', color: null, hidden: false },
  ];
  expect(rangeText({ sheet, range: range(0, 1, 9, 1) }, sheets, sheet)).toBe('B1:B10');
  expect(rangeText({ sheet: 'sheet-2', range: range(0, 0, 0, 0) }, sheets, sheet)).toBe(
    "'My data'!A1",
  );
  expect(parseRange('c2:c5', sheets, sheet, size)).toEqual({ sheet, range: range(1, 2, 4, 2) });
  expect(parseRange("'my data'!A1:B2", sheets, sheet, size)).toEqual({
    sheet: 'sheet-2',
    range: range(0, 0, 1, 1),
  });
  expect(parseRange('Nowhere!A1', sheets, sheet, size)).toBeUndefined();
  expect(parseRange('hello', sheets, sheet, size)).toBeUndefined();
});

test('text-only source lines supply categories instead of empty numeric series', () => {
  const data = cells([
    ['Sales', 'Month', 'Region', 'Costs'],
    ['10', 'Jan', 'East', '4'],
    ['20', 'Feb', 'North', '8'],
    ['15', 'Mar', 'West', '6'],
    ['0', 'Apr', 'East', '0'],
  ]);
  expect(newChartSpec(range(0, 0, 4, 3), data)).toMatchObject({
    header: true,
    labels: { sheet, range: range(0, 1, 4, 1) },
    series: [
      { range: { sheet, range: range(0, 0, 4, 0) } },
      { range: { sheet, range: range(0, 3, 4, 3) } },
    ],
  });
});
