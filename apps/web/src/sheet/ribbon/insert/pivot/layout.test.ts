import type { PivotData, PivotTable, Value } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { layoutReport } from './layout.ts';

const text = (value: string): Value => ({ type: 'text', value });
const display = (value: Value) =>
  value.type === 'text' ? value.value : value.type === 'number' ? String(value.value) : '';
const number = (n: number | undefined) => (n === undefined ? '' : String(n));

const pivot: PivotTable = {
  id: 'p',
  anchor: { row: 2, col: 0 },
  source: { type: 'missing' },
  rows: [0, 1],
  columns: [],
  measures: [{ field: 2, aggregate: 'sum' }],
  filters: [],
};

const data: PivotData = {
  fields: ['Region', 'Rep', 'Sales'],
  rowLabels: [],
  columnLabels: [[]],
  values: [],
  rowTotals: [],
  columnTotals: [[30]],
  grandTotals: [30],
  sourceRows: [],
  rowItems: [
    { depth: 0, label: text('East'), values: [10], totals: [10], leaf: false },
    { depth: 1, label: text('Ann'), values: [10], totals: [10], leaf: true },
    { depth: 0, label: { type: 'empty' }, values: [20], totals: [20], leaf: false },
    { depth: 1, label: text('Bo'), values: [20], totals: [20], leaf: true },
  ],
};

const texts = (rows: { text: string }[][]) => rows.map((row) => row.map((cell) => cell.text));

describe('layoutReport', () => {
  test('lays out compact rows with subtotals, (blank) and the grand total', () => {
    const layout = layoutReport(pivot, data, display, number);
    if (layout.placeholder) throw new Error('expected a report');
    expect(texts(layout.rows)).toEqual([
      ['Row Labels', 'Sum of Sales'],
      ['East', '10'],
      ['Ann', '10'],
      ['(blank)', '20'],
      ['Bo', '20'],
      ['Grand Total', '30'],
    ]);
    expect(layout.rows[1]?.[0]).toMatchObject({ strong: true, depth: 0 });
    expect(layout.rows[2]?.[0]).toMatchObject({ strong: false, depth: 1 });
  });

  test('puts report filters on top, with a blank row under them', () => {
    const filtered = { ...pivot, filters: [{ field: 0, selected: [text('East')] }] };
    const layout = layoutReport(filtered, data, display, number);
    if (layout.placeholder) throw new Error('expected a report');
    expect(texts(layout.rows).slice(0, 3)).toEqual([
      ['Region', 'East'],
      [],
      ['Row Labels', 'Sum of Sales'],
    ]);
  });

  test('is a placeholder until a field is chosen', () => {
    const empty = { ...pivot, rows: [], measures: [] };
    expect(layoutReport(empty, data, display, number).placeholder).toBe(true);
  });

  test('has Column Labels and a Grand Total column with column fields', () => {
    const across = { ...pivot, rows: [0], columns: [1] };
    const crossed: PivotData = {
      ...data,
      columnLabels: [[text('Ann')], [text('Bo')]],
      columnTotals: [[10], [20]],
      rowItems: [{ depth: 0, label: text('East'), values: [10, 20], totals: [30], leaf: true }],
    };
    const layout = layoutReport(across, crossed, display, number);
    if (layout.placeholder) throw new Error('expected a report');
    expect(texts(layout.rows)).toEqual([
      ['Sum of Sales', 'Column Labels'],
      ['Row Labels', 'Ann', 'Bo', 'Grand Total'],
      ['East', '10', '20', '30'],
      ['Grand Total', '10', '20', '30'],
    ]);
  });
});

test('SHEETS-PIVOT-003 tabular labels, bottom subtotals, blank rows and grand totals', () => {
  const layout = layoutReport(
    {
      ...pivot,
      design: {
        layout: 'tabular',
        subtotals: 'bottom',
        grandColumns: false,
        blankRows: true,
        repeatLabels: true,
      },
    },
    data,
    display,
    number,
  );
  if (layout.placeholder) throw new Error('expected report');
  expect(texts(layout.rows)).toEqual([
    ['Region', 'Rep', 'Sum of Sales'],
    ['East', 'Ann', '10'],
    ['East Total', '', '10'],
    [],
    ['(blank)', 'Bo', '20'],
    ['(blank) Total', '', '20'],
    [],
  ]);
});
