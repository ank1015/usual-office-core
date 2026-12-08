// The acceptance tests of spec/changes/changes.md for the spreadsheet engine: a change gives
// the same grids on every copy that applies it.

import { describe, expect, test } from 'vitest';

import {
  Access,
  CoreError,
  fromA1,
  protectionHash,
  Workbook,
  type Clock,
  type Op,
} from '../../packages/core/src/sheets.ts';

function at(year: number, month: number, day: number, hour = 12, utcOffsetMinutes = 0): Clock {
  return { unixMs: Date.UTC(year, month - 1, day, hour), utcOffsetMinutes };
}

function first(workbook: Workbook): string {
  return workbook.sheets()[0]?.id ?? '';
}

function setCell(sheet: string, address: string, input: string): Op {
  const { row, col } = fromA1(address);
  return { type: 'setCell', sheet, row, col, input };
}

function valueOf(workbook: Workbook, address: string) {
  const { row, col } = fromA1(address);
  return workbook.cells(first(workbook)).find((c) => c.row === row && c.col === col)?.value;
}

function values(workbook: Workbook) {
  return workbook.cells(first(workbook)).map(({ row, col, value }) => ({ row, col, value }));
}

/** A copy of a workbook, as another device reads it from its file. */
function copy(workbook: Workbook): Workbook {
  return Workbook.fromJson(workbook.toJson());
}

function refusedWith(fn: () => void): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof CoreError) return error.code;
    throw error;
  }
  throw new Error('it was not refused');
}

describe('[CHANGE-SAME-001] time', () => {
  test("a change keeps what its own time gives, whatever the device's clock", () => {
    using one = Workbook.create();
    const sheet = first(one);
    const rows = [1, 2, 3].map((row) =>
      setCell(sheet, `A${row}`, '=IF(TODAY()>45658, -ROW(), ROW())'),
    );
    one.apply(
      [...rows, setCell(sheet, 'B1', 'a'), setCell(sheet, 'B2', 'b')],
      at(2020, 6, 1),
      'c1',
    );
    using two = copy(one);
    one.setClock(at(2019, 1, 1));
    two.setClock(at(2031, 12, 31, 23, 600));
    const change: Op[] = [
      {
        type: 'sortRange',
        sheet,
        range: { startRow: 0, startCol: 0, endRow: 2, endCol: 1 },
        keys: [{ column: 0, ascending: true }],
        hasHeader: false,
      },
      setCell(sheet, 'C1', '1/2'),
      setCell(sheet, 'C2', '=TODAY()'),
    ];
    one.apply(change, at(2026, 3, 4), 'c2');
    two.apply(change, at(2026, 3, 4), 'c2');
    expect(two.toJson()).toBe(one.toJson());
    // Sorted by the change's date, after 2025: the rows turned round.
    expect(valueOf(one, 'B2')).toEqual({ type: 'text', value: 'b' });
    expect(valueOf(one, 'B3')).toEqual({ type: 'text', value: 'a' });
    // 2 January and 4 March of the change's year.
    expect(valueOf(one, 'C1')).toEqual({ type: 'number', value: 46024 });
    expect(valueOf(two, 'C2')).toEqual({ type: 'number', value: 46085 });
  });

  test('a clock moving on changes what a copy shows, never its file', () => {
    using book = Workbook.create();
    const sheet = first(book);
    book.apply([setCell(sheet, 'A1', '=TODAY()')], at(2026, 3, 4), 'c1');
    const saved = book.toJson();
    expect(book.tick(at(2026, 3, 5))).toBe(true);
    expect(valueOf(book, 'A1')).toEqual({ type: 'number', value: 46086 });
    expect(book.toJson()).toBe(saved);
  });
});

describe('[CHANGE-SAME-002] random numbers', () => {
  test('copies that applied the same changes show the same numbers', () => {
    using one = Workbook.create();
    const sheet = first(one);
    one.apply(
      [
        setCell(sheet, 'A1', '=RAND()'),
        setCell(sheet, 'A2', '=RANDBETWEEN(1, 1000000)'),
        setCell(sheet, 'B1', '=RANDARRAY(2, 2)'),
      ],
      at(2026, 3, 4),
      'c1',
    );
    expect(one.lastChange()).toBe('c1');
    using two = copy(one);
    expect(values(two)).toEqual(values(one));
    // Worked out again on one copy, for its view: the numbers stay.
    const shown = values(one);
    one.setClock(at(2026, 3, 5));
    one.tick(at(2026, 3, 6));
    expect(values(one)).toEqual(shown);
    for (const [i, change] of [
      setCell(sheet, 'C1', 'x'),
      { type: 'setColumnWidth', sheet, start: 3, end: 3, width: 90 } as Op,
    ].entries()) {
      one.apply(change, at(2026, 3, 7 + i), `c${i + 2}`);
      two.apply(change, at(2026, 3, 7 + i), `c${i + 2}`);
      expect(values(two)).toEqual(values(one));
      expect(two.toJson()).toBe(one.toJson());
      using three = copy(one);
      expect(values(three)).toEqual(values(one));
    }
    expect(JSON.parse(one.toJson()).lastChange).toBe('c3');
    expect(refusedWith(() => one.apply(setCell(sheet, 'C1', 'y'), at(2026, 3, 9), ''))).toBe(
      'invalid_data',
    );
  });
});

describe('[CHANGE-SAME-003] access', () => {
  test('each author applies changes with their own access, which no file carries', () => {
    using book = Workbook.create();
    const sheet = first(book);
    book.apply(
      [
        setCell(sheet, 'A1', 'kept'),
        {
          type: 'setSheetProtection',
          sheet,
          protection: { enabled: true, allowed: [], password: protectionHash('secret') },
        },
      ],
      at(2026, 3, 4),
      'protect',
    );
    using owner = book.swapAccess(Access.none());
    // A unlocks the sheet; B does not know the password.
    book.accessProtection(sheet, undefined, 'secret');
    using a = book.swapAccess(Access.none());
    expect(book.protectionPaused(sheet)).toBe(false);
    expect(refusedWith(() => book.apply(setCell(sheet, 'A1', 'by b'), at(2026, 3, 4), 'b1'))).toBe(
      'sheet_protected',
    );
    const saved = book.toJson();
    using b = book.swapAccess(a);
    expect(book.protectionPaused(sheet)).toBe(true);
    expect(book.toJson()).toBe(saved);
    book.apply(setCell(sheet, 'A1', 'by a'), at(2026, 3, 4), 'a1');
    expect(valueOf(book, 'A1')).toEqual({ type: 'text', value: 'by a' });
    using reopened = copy(book);
    expect(reopened.protectionPaused(sheet)).toBe(false);
    // An access given away is spent.
    expect(() => book.swapAccess(a)).toThrow(CoreError);
    void owner;
    void b;
  });
});
