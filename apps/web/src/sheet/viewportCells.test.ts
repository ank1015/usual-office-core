import { Workbook } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { indexCells } from './gridSelection.ts';
import { syncViewportCells } from './viewportCells.ts';

describe('viewport-backed sheet cells', () => {
  test('loads chunks lazily, patches edits incrementally, and preserves unchanged row identity', () => {
    using book = Workbook.create();
    const sheet = book.sheets()[0]?.id ?? '';
    book.apply([
      { type: 'setCell', sheet, row: 0, col: 0, input: '10' },
      { type: 'setCell', sheet, row: 1, col: 0, input: '20' },
      { type: 'setCell', sheet, row: 200, col: 3, input: 'far' },
    ]);

    const v0 = syncViewportCells(book, sheet, 0, 0);
    // StrictMode double render with the same version returns the identical entry.
    expect(syncViewportCells(book, sheet, 0, 0)).toBe(v0);

    expect(v0.used).toEqual({ row: 200, col: 3 });
    expect(v0.index.get(0, 0)?.input).toBe('10');
    expect(v0.index.get(1, 0)?.input).toBe('20');
    expect(v0.index.get(200, 3)?.input).toBe('far');
    expect(v0.index.get(2, 0)).toBeUndefined();

    // Edit row 0 only; row 1 and row 200 keep exact reference identity for GridRow memoization.
    book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '99' });
    const v1 = syncViewportCells(book, sheet, 1, 0);
    expect(v1.index.get(0, 0)?.input).toBe('99');
    expect(v1.index.get(1, 0)?.input).toBe('20');
    expect(v1.index.rowEquals(0, v0.index)).toBe(false);
    expect(v1.index.rowEquals(1, v0.index)).toBe(true);
    expect(v1.index.rowEquals(200, v0.index)).toBe(true);

    // Deleting the far edge cell shrinks `used`.
    book.apply({
      type: 'clearCells',
      sheet,
      ranges: [{ startRow: 200, startCol: 3, endRow: 200, endCol: 3 }],
    });
    const v2 = syncViewportCells(book, sheet, 2, 0);
    expect(v2.used).toEqual({ row: 1, col: 0 });
    expect(v2.index.get(200, 3)).toBeUndefined();
    expect(v2.allCells().map((c) => `${c.row}:${c.col}=${c.input}`)).toEqual(['0:0=99', '1:0=20']);
  });

  test('refreshes used bounds on pure format/merge changes without snapping back on later edits', () => {
    using book = Workbook.create();
    const sheet = book.sheets()[0]?.id ?? '';
    const v0 = syncViewportCells(book, sheet, 0, 0);
    expect(v0.used).toBeUndefined();

    book.apply({
      type: 'setFormat',
      sheet,
      range: { startRow: 9, startCol: 3, endRow: 9, endCol: 3 },
      format: { bold: true },
    });
    const v1 = syncViewportCells(book, sheet, 1, 1);
    expect(v1.used).toEqual({ row: 9, col: 3 });

    // A subsequent cell edit inside A1 does not bump layoutVersion, yet must keep formatted used bounds.
    book.apply({ type: 'setCell', sheet, row: 0, col: 0, input: 'hi' });
    const v2 = syncViewportCells(book, sheet, 2, 1);
    expect(v2.used).toEqual({ row: 9, col: 3 });
    expect(v2.index.get(0, 0)?.input).toBe('hi');
  });

  test('delegates jump and currentRegion to the engine across chunks', () => {
    using book = Workbook.create();
    const sheet = book.sheets()[0]?.id ?? '';
    book.apply([
      { type: 'setCell', sheet, row: 0, col: 0, input: 'a' },
      { type: 'setCell', sheet, row: 1, col: 0, input: 'b' },
      { type: 'setCell', sheet, row: 1, col: 1, input: 'c' },
      { type: 'setCell', sheet, row: 2, col: 1, input: 'd' },
      { type: 'setCell', sheet, row: 300, col: 0, input: 'e' },
    ]);

    const v = syncViewportCells(book, sheet, 0, 0);
    const full = indexCells(book.cells(sheet));
    expect(v.index.currentRegion({ row: 0, col: 0 })).toEqual(
      full.currentRegion({ row: 0, col: 0 }),
    );
    expect(v.index.currentRegion({ row: 0, col: 0 })).toEqual({
      startRow: 0,
      startCol: 0,
      endRow: 2,
      endCol: 1,
    });
    expect(v.index.jump({ row: 1, col: 0 }, 'row', 1, 1000)).toEqual(
      full.jump({ row: 1, col: 0 }, 'row', 1, 1000),
    );
    expect(v.index.jump({ row: 1, col: 0 }, 'row', 1, 1000)).toEqual({ row: 300, col: 0 });
    expect(v.index.columnCells(0).map((c) => c.row)).toEqual([0, 1, 300]);
  });

  test('does not share mutable chunk map across versions when patching from empty sheet', () => {
    using book = Workbook.create();
    const sheet = book.sheets()[0]?.id ?? '';
    const v0 = syncViewportCells(book, sheet, 0, 0);
    expect(v0.index.get(0, 0)).toBeUndefined();

    book.apply({
      type: 'setCell',
      sheet,
      row: 0,
      col: 0,
      input: '=TEXTSPLIT("oneXtwo;three","x",";",TRUE,1,"pad")',
    });
    const v1 = syncViewportCells(book, sheet, 1, 0);
    // Loading chunk 0 via row 0 must not mutate v0's chunk map or fool rowEquals for row 1.
    expect(v1.index.rowEquals(0, v0.index)).toBe(false);
    expect(v1.index.get(0, 1)?.display).toBe('two');
    expect(v1.index.rowEquals(1, v0.index)).toBe(false);
    expect(v1.index.get(1, 1)?.display).toBe('pad');
  });
});
