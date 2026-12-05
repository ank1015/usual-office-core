import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { expect, test } from 'vitest';

import { Workbook } from '@usual-office/core/sheets';

const sheet = 'sheet-1';
test('a change is applied at its own time, and its reverse undoes it', () => {
  using book = Workbook.create();
  const before = book.toJson();
  const applied = book.apply(
    [
      { type: 'setCell', sheet, row: 0, col: 0, input: '=NOW()' },
      { type: 'setCell', sheet, row: 1, col: 0, input: 'two' },
    ],
    { unixMs: 1_800_000_000_000, utcOffsetMinutes: 0 },
  );
  // 2027-01-15 08:00 UTC, as a serial number.
  expect(book.cells(sheet)[0]?.value).toEqual({
    type: 'number',
    value: 1_800_000_000_000 / 86_400_000 + 25_569,
  });
  expect(applied.changed.on).toEqual([
    {
      sheet,
      all: false,
      cells: { startRow: 0, startCol: 0, endRow: 1, endCol: 0 },
      layout: false,
      parts: [],
    },
  ]);
  expect(applied.reverse).toEqual([
    {
      type: 'restore',
      sheets: [
        {
          sheet,
          parts: {
            cells: [
              { row: 0, col: 0, input: null },
              { row: 1, col: 0, input: null },
            ],
          },
        },
      ],
    },
  ]);
  const redo = book.apply(applied.reverse);
  expect(book.toJson()).toBe(before);
  book.apply(redo.reverse);
  expect(book.cells(sheet).map(({ input }) => input)).toEqual(['=NOW()', 'two']);
});

test('a refused change changes nothing and says why', () => {
  using book = Workbook.create();
  const before = book.toJson();
  expect(() =>
    book.apply([
      { type: 'setCell', sheet, row: 0, col: 0, input: 'kept?' },
      { type: 'removeSheet', sheet },
    ]),
  ).toThrow(expect.objectContaining({ code: 'last_visible_sheet' }));
  expect(book.toJson()).toBe(before);
});

test('a range is read by its address, and a sheet summed up, by name too', () => {
  using book = Workbook.create();
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '2' });
  book.apply({ type: 'setCell', sheet, row: 1, col: 0, input: '=A1*3' });
  const read = book.readRange('Sheet1', 'A1:A2');
  expect(read.address).toBe('A1:A2');
  expect(read.rows.map(([cell]) => [cell?.input, cell?.display])).toEqual([
    ['2', '2'],
    ['=A1*3', '6'],
  ]);
  expect(book.sheetSummary(sheet)).toMatchObject({
    name: 'Sheet1',
    used: 'A1:A2',
    cells: 2,
    formulas: 1,
  });
  expect(() => book.readRange(sheet, 'nowhere')).toThrow(
    expect.objectContaining({ code: 'invalid_address' }),
  );
});

test('the engine loads in Node, outside the tests, from the same wasm', () => {
  const script = fileURLToPath(new URL('./node-script.ts', import.meta.url));
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  expect(JSON.parse(out)).toEqual({ documentIntact: true, display: '42', version: 2 });
});

test('a refused batch preserves the displayed values of volatile formulas', () => {
  using book = Workbook.create();
  book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '=RAND()' });
  const cells = book.cells(sheet);
  expect(() =>
    book.apply([
      { type: 'setCell', sheet, row: 0, col: 0, input: 'gone' },
      { type: 'removeSheet', sheet },
    ]),
  ).toThrow(expect.objectContaining({ code: 'last_visible_sheet' }));
  expect(book.cells(sheet)).toEqual(cells);
});

test('an invalid batch clock is refused before any edits', () => {
  using book = Workbook.create();
  expect(() =>
    book.apply(
      { type: 'setCell', sheet, row: 0, col: 0, input: '=NOW()' },
      {
        unixMs: Number.NaN,
        utcOffsetMinutes: 0,
      },
    ),
  ).toThrow(expect.objectContaining({ code: 'invalid_clock' }));
  expect(book.cells(sheet)).toEqual([]);
});
