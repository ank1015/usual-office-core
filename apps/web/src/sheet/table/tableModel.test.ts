import type { CellView, Op, TableView, Value } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { dataRegion, guessType, insertOps, invalidReason, withGrowth } from './tableModel.ts';

const text = (value: string): Value => ({ type: 'text', value });
const number = (value: number): Value => ({ type: 'number', value });

describe('guessType', () => {
  test('a column of one kind of value gets its type', () => {
    expect(guessType([{ value: { type: 'bool', value: true }, format: undefined }])).toEqual({
      type: 'checkbox',
    });
    expect(
      guessType([
        { value: number(0.1), format: { numberFormat: { kind: 'percent' } } },
        { value: { type: 'empty' }, format: undefined },
      ]),
    ).toEqual({ type: 'percent' });
    expect(guessType([{ value: number(3), format: undefined }])).toEqual({ type: 'number' });
    expect(guessType([{ value: text('a'), format: undefined }])).toEqual({ type: 'text' });
    expect(guessType([])).toEqual({ type: 'auto' });
    expect(
      guessType([
        { value: text('a'), format: undefined },
        { value: number(1), format: undefined },
      ]),
    ).toEqual({ type: 'auto' });
  });

  test('a few repeated values are a dropdown, in the order they come', () => {
    const type = guessType(
      ['Open', 'Done', 'Open'].map((v) => ({ value: text(v), format: undefined })),
    );
    expect(type.type === 'dropdown' && type.options.map((o) => o.value)).toEqual(['Open', 'Done']);
    expect(
      guessType([...'abcdefghi', 'a'].map((v) => ({ value: text(v), format: undefined }))).type,
    ).toBe('text');
  });
});

test('the data region takes in what touches it, corners included', () => {
  const filled = new Set(['1:1', '1:2', '2:3', '5:5']);
  const cellAt = (row: number, col: number) =>
    filled.has(`${row}:${col}`) ? ({ row, col, input: 'x' } as CellView) : undefined;
  expect(dataRegion(cellAt, { row: 1, col: 1 }, 100, 26)).toEqual({
    startRow: 1,
    endRow: 2,
    startCol: 1,
    endCol: 3,
  });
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
