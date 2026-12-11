import type { CellView, Op, TableView, Value } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { convertOps, insertOps, invalidReason, withGrowth } from './tableModel.ts';

const text = (value: string): Value => ({ type: 'text', value });
const number = (value: number): Value => ({ type: 'number', value });

test('TBL-06, TBL-13: new tables assign unique headers without adding column types', () => {
  const headers = ['Units', 'units', 'Units2', ''];
  const range = { startRow: 0, startCol: 0, endRow: 3, endCol: 3 };
  const cellAt = (row: number, col: number) =>
    ({
      row,
      col,
      input: headers[col],
      value: text(headers[col] ?? ''),
    }) as CellView;
  expect(convertOps('s', range, 't', 'Table1', cellAt)).toEqual([
    { type: 'addTable', sheet: 's', id: 't', range, name: 'Table1', hasHeader: true },
    { type: 'setCell', sheet: 's', row: 0, col: 1, input: 'units3' },
    { type: 'setCell', sheet: 's', row: 0, col: 3, input: 'Column 1' },
  ]);
});

test('a value is checked against its column type', () => {
  expect(invalidReason({ type: 'number' }, text('x'))).toBe('Enter a number');
  expect(invalidReason({ type: 'number' }, number(2))).toBeUndefined();
  expect(invalidReason({ type: 'rating' }, number(6))).toBeDefined();
  expect(invalidReason({ type: 'dropdown', options: [{ value: 'a' }] }, text('a'))).toBeUndefined();
  expect(invalidReason({ type: 'checkbox' }, { type: 'empty' })).toBeUndefined();
});

const table: TableView = {
  id: 't',
  name: 'Table1',
  range: { startRow: 0, endRow: 2, startCol: 0, endCol: 1 },
  hasHeader: true,
  columns: [
    { name: 'A', columnType: { type: 'auto' } },
    { name: 'B', columnType: { type: 'currency' } },
  ],
  style: {},
};

function grow(ops: Op[]) {
  return withGrowth(ops, {
    tables: () => [table],
    merges: () => [],
    formats: () => [
      {
        range: { startRow: 1, endRow: 2, startCol: 1, endCol: 1 },
        format: { numberFormat: { kind: 'currency' } },
      },
    ],
    cellAt: () => undefined,
  });
}

describe('withGrowth', () => {
  test('typing right below the table takes the row in, formatted for its columns', () => {
    const set: Op = { type: 'setCell', sheet: 's', row: 3, col: 0, input: 'x' };
    expect(grow([set])).toEqual([
      { type: 'resizeTable', table: 't', range: { ...table.range, endRow: 3 } },
      {
        type: 'setFormat',
        sheet: 's',
        range: { startRow: 3, endRow: 3, startCol: 1, endCol: 1 },
        format: { numberFormat: { kind: 'currency' } },
      },
      set,
    ]);
  });

  test('SHEETS-HOME-005: a guessed numeric column with General data keeps General when it grows', () => {
    const set: Op = { type: 'setCell', sheet: 's', row: 3, col: 1, input: '13' };
    const numeric = {
      ...table,
      columns: [
        { name: 'A', columnType: { type: 'auto' as const } },
        { name: 'B', columnType: { type: 'number' as const } },
      ],
    };
    expect(
      withGrowth([set], {
        tables: () => [numeric],
        merges: () => [],
        formats: () => [
          {
            range: { startRow: 1, endRow: 1, startCol: 1, endCol: 1 },
            format: { numberFormat: { kind: 'number' } },
          },
        ],
        cellAt: () => undefined,
      }),
    ).toEqual([{ type: 'resizeTable', table: 't', range: { ...table.range, endRow: 3 } }, set]);
  });

  test('typing right of it takes the column in, named in the header', () => {
    const set: Op = { type: 'setCell', sheet: 's', row: 1, col: 2, input: 'x' };
    expect(grow([set])).toEqual([
      { type: 'resizeTable', table: 't', range: { ...table.range, endCol: 2 } },
      { type: 'setCell', sheet: 's', row: 0, col: 2, input: 'Column 1' },
      set,
    ]);
  });

  test('TBL-05: auto-expansion does not absorb other data in the adjacent row', () => {
    const edit: Op = { type: 'setCell', sheet: 's', row: 3, col: 0, input: 'New' };
    expect(
      withGrowth([edit], {
        tables: () => [table],
        merges: () => [],
        formats: () => [],
        cellAt: (_sheet, row, col) =>
          row === 3 && col === 1
            ? ({ row, col, input: 'Existing', value: text('Existing') } as CellView)
            : undefined,
      }),
    ).toEqual([edit]);
  });

  test('typing farther away, emptying, or a structural change leaves it', () => {
    const far: Op = { type: 'setCell', sheet: 's', row: 4, col: 0, input: 'x' };
    const empty: Op = { type: 'setCell', sheet: 's', row: 3, col: 0, input: '' };
    expect(grow([far])).toEqual([far]);
    expect(grow([empty])).toEqual([empty]);
    const insert: Op = { type: 'insertRows', sheet: 's', at: 0, count: 1 };
    const set: Op = { type: 'setCell', sheet: 's', row: 3, col: 0, input: 'x' };
    expect(grow([insert, set])).toEqual([insert, set]);
  });
});

test('a row inserted after the last is taken in', () => {
  const ops = insertOps('s', table, { row: 2, col: 0 }, 'below');
  expect(ops[0]).toEqual({
    type: 'insertCells',
    sheet: 's',
    range: { startRow: 3, endRow: 3, startCol: 0, endCol: 1 },
    shift: 'down',
  });
  expect(ops[1]).toEqual({ type: 'resizeTable', table: 't', range: { ...table.range, endRow: 3 } });
});
