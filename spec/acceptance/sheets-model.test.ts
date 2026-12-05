// The acceptance tests of spec/sheets/model.md, through the engine. They use what the engine
// does not have yet (formats, borders, merges, layout): until it does, they do not compile.

import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { CoreError, fromA1, Workbook } from '../../packages/core/src/index.ts';

function first(workbook: Workbook): string {
  return workbook.sheets()[0]?.id ?? '';
}

/** A range by its addresses, such as `range('A1', 'B3')`. */
function range(from: string, to: string = from) {
  const a = fromA1(from);
  const b = fromA1(to);
  return { startRow: a.row, startCol: a.col, endRow: b.row, endCol: b.col };
}

function setInput(workbook: Workbook, address: string, input: string, sheet = first(workbook)) {
  const { row, col } = fromA1(address);
  workbook.apply({ type: 'setCell', sheet, row, col, input });
}

function inputOf(workbook: Workbook, address: string, sheet = first(workbook)) {
  const { row, col } = fromA1(address);
  return workbook.cells(sheet).find((c) => c.row === row && c.col === col)?.input;
}

/** The error code an operation is refused with: it must be refused. */
function refusedWith(fn: () => void): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof CoreError) return error.code;
    throw error;
  }
  throw new Error('it was not refused');
}

describe('[SHEETS-MODEL-001] cell formats', () => {
  test('setFormat sets what it is given on every cell of the range, and leaves the rest', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({
      type: 'setFormat',
      sheet,
      range: range('A1', 'B2'),
      format: { bold: true, fontSize: 14, textColor: '#1e6b45' },
    });
    workbook.apply({ type: 'setFormat', sheet, range: range('B2'), format: { italic: true } });

    const base = { bold: true, fontSize: 14, textColor: '#1e6b45' };
    const patched = { ...base, italic: true };
    // The four cells in A1:B2, in row then column order, with only B2 patched.
    expect(workbook.formats(sheet)).toEqual([
      { row: 0, col: 0, format: base },
      { row: 0, col: 1, format: base },
      { row: 1, col: 0, format: base },
      { row: 1, col: 1, format: patched },
    ]);
    expect(workbook.format(sheet, 1, 1)).toEqual(patched);
    expect(workbook.format(sheet, 2, 2)).toEqual({});
  });

  test('every attribute can be set, and null unsets one', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const format = {
      numberFormat: { kind: 'custom', pattern: '#,##0.00' },
      fontFamily: 'Inter',
      fontSize: 10,
      italic: false,
      strikethrough: true,
      underline: true,
      textColor: '#aBcDeF',
      fillColor: '#FFeeAA',
      horizontalAlign: 'center',
      verticalAlign: 'top',
      wrap: 'clip',
      rotation: 45,
    } as const;
    workbook.apply({
      type: 'setFormat',
      sheet,
      range: range('A1'),
      format: { ...format, bold: true },
    });
    const normalized = { ...format, textColor: '#abcdef', fillColor: '#ffeeaa' };
    expect(workbook.format(sheet, 0, 0)).toEqual({ ...normalized, bold: true });

    workbook.apply({
      type: 'setFormat',
      sheet,
      range: range('A1'),
      format: { rotation: 'vertical' },
    });
    expect(workbook.format(sheet, 0, 0).rotation).toBe('vertical');

    workbook.apply({ type: 'setFormat', sheet, range: range('A1'), format: { bold: null } });
    expect(workbook.format(sheet, 0, 0)).toEqual({ ...normalized, rotation: 'vertical' });
    workbook.apply({ type: 'setFormat', sheet, range: range('B1'), format: { bold: true } });
    workbook.apply({ type: 'setFormat', sheet, range: range('B1'), format: { bold: null } });
    // Unsetting B1's only attribute also drops B1 from the list.
    expect(workbook.formats(sheet)).toHaveLength(1);
    expect(workbook.format(sheet, 0, 1)).toEqual({});
  });

  test('a custom pattern is read back verbatim without checking its syntax', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    // Leading spaces and a quote with no closing quote are data for this API.
    const numberFormat = { kind: 'custom', pattern: '  "unterminated' } as const;
    workbook.apply({ type: 'setFormat', sheet, range: range('A1'), format: { numberFormat } });
    expect(workbook.format(sheet, 0, 0)).toEqual({ numberFormat });
  });

  test('number format kinds and the endpoints for size and rotation are accepted', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const kind of [
      'automatic',
      'number',
      'percent',
      'scientific',
      'accounting',
      'financial',
      'currency',
      'currencyRounded',
      'date',
      'time',
      'dateTime',
      'duration',
      'text',
    ] as const) {
      const numberFormat = { kind };
      workbook.apply({ type: 'setFormat', sheet, range: range('A1'), format: { numberFormat } });
      expect(workbook.format(sheet, 0, 0)).toEqual({ numberFormat });
    }
    for (const format of [
      { fontSize: 1, rotation: -90 },
      { fontSize: 400, rotation: 90 },
    ]) {
      workbook.apply({ type: 'setFormat', sheet, range: range('A1'), format });
      expect(workbook.format(sheet, 0, 0)).toMatchObject(format);
    }
  });

  test('clearFormat unsets every attribute in its range, without changing inputs', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1', 'hello');
    const format = { bold: true, fontSize: 14 };
    workbook.apply({ type: 'setFormat', sheet, range: range('A1', 'B2'), format });
    setInput(workbook, 'A1', 'changed');
    expect(workbook.format(sheet, 0, 0)).toEqual(format);
    // A2 has no input, and keeps its format.
    expect(workbook.format(sheet, 1, 0)).toEqual(format);

    workbook.apply({ type: 'clearFormat', sheet, range: range('A1', 'A2') });
    // Only B1 and B2 are outside the cleared range.
    expect(workbook.formats(sheet)).toEqual([
      { row: 0, col: 1, format },
      { row: 1, col: 1, format },
    ]);
    expect(inputOf(workbook, 'A1')).toBe('changed');
  });

  test('values out of their bounds are refused, and change nothing', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const invalid of [
      { fontSize: 0 },
      { fontSize: 401 },
      { textColor: 'red' },
      { fillColor: '#FFF' },
      { rotation: 100 },
      { rotation: -91 },
      { numberFormat: { kind: 'custom' } },
    ]) {
      const format = { bold: true, ...invalid };
      expect(
        refusedWith(() =>
          workbook.apply({ type: 'setFormat', sheet, range: range('A1'), format } as never),
        ),
        JSON.stringify(format),
      ).toBe('invalid_format');
      expect(workbook.formats(sheet)).toEqual([]);
    }
  });

  test('reversed and out-of-sheet ranges are refused without changing formats', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const bounds of [
      range('A2', 'A1'),
      range('B1', 'A1'),
      // Row and column counts are one more than the last valid indexes.
      { ...range('A1'), endRow: 1_048_576 },
      { ...range('A1'), endCol: 16_384 },
    ]) {
      expect(
        refusedWith(() =>
          workbook.apply({ type: 'setFormat', sheet, range: bounds, format: { bold: true } }),
        ),
      ).toBe('out_of_bounds');
      expect(workbook.formats(sheet)).toEqual([]);
    }
  });
});

describe('[SHEETS-MODEL-002] borders', () => {
  const thin = { style: 'solid', color: '#000000' } as const;
  const thick = { style: 'solidThick', color: '#1e6b45' } as const;

  test('outer and inner lines of a range are the lines between its cells', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const borders = {
      top: thin,
      bottom: { style: 'solidMedium', color: '#111111' },
      left: thick,
      right: { style: 'dashed', color: '#222222' },
      innerHorizontal: { style: 'dotted', color: '#333333' },
      innerVertical: { style: 'double', color: '#444444' },
    } as const;
    workbook.apply({ type: 'setBorders', sheet, range: range('B2', 'C3'), borders });
    const { horizontal, vertical } = workbook.borders(sheet);
    // Horizontal lines: above rows 2, 3 and 4 (row indexes 1, 2, 3), in columns B and C (1, 2).
    expect(horizontal).toEqual([
      { row: 1, col: 1, border: borders.top },
      { row: 1, col: 2, border: borders.top },
      { row: 2, col: 1, border: borders.innerHorizontal },
      { row: 2, col: 2, border: borders.innerHorizontal },
      { row: 3, col: 1, border: borders.bottom },
      { row: 3, col: 2, border: borders.bottom },
    ]);
    // Vertical lines: left of columns B, C and D (1, 2, 3), in rows 2 and 3 (1, 2).
    expect(vertical).toEqual([
      { row: 1, col: 1, border: borders.left },
      { row: 1, col: 2, border: borders.innerVertical },
      { row: 1, col: 3, border: borders.right },
      { row: 2, col: 1, border: borders.left },
      { row: 2, col: 2, border: borders.innerVertical },
      { row: 2, col: 3, border: borders.right },
    ]);
  });

  test('the bottom of A1 and the top of A2 are one line; null takes a border off', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('A1'),
      borders: { top: thin, bottom: thin, left: thin },
    });
    workbook.apply({ type: 'setBorders', sheet, range: range('A2'), borders: { top: thick } });
    expect(workbook.borders(sheet).horizontal).toEqual([
      { row: 0, col: 0, border: thin },
      { row: 1, col: 0, border: thick },
    ]);

    workbook.apply({ type: 'setBorders', sheet, range: range('A2'), borders: { top: null } });
    // Only A2's top edge (the shared line at row index 1) is cleared.
    expect(workbook.borders(sheet)).toEqual({
      horizontal: [{ row: 0, col: 0, border: thin }],
      vertical: [{ row: 0, col: 0, border: thin }],
    });
  });

  test('mixed-case border colours are normalized; invalid colours change nothing', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('A1'),
      borders: { top: { ...thin, color: '#aB12Cd' } },
    });
    const expected = {
      horizontal: [{ row: 0, col: 0, border: { ...thin, color: '#ab12cd' } }],
      vertical: [],
    };
    expect(workbook.borders(sheet)).toEqual(expected);
    expect(
      refusedWith(() =>
        workbook.apply({
          type: 'setBorders',
          sheet,
          range: range('A1'),
          borders: { top: null, right: { ...thin, color: '#abc' } },
        }),
      ),
    ).toBe('invalid_format');
    expect(workbook.borders(sheet)).toEqual(expected);
  });

  test('lines not given are left as they were', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'setBorders', sheet, range: range('A1'), borders: { left: thin } });
    workbook.apply({ type: 'setBorders', sheet, range: range('A1'), borders: { right: thick } });
    expect(workbook.borders(sheet).vertical).toEqual([
      { row: 0, col: 0, border: thin },
      { row: 0, col: 1, border: thick },
    ]);
  });
});

describe('[SHEETS-MODEL-003] merged cells', () => {
  test('merging all keeps the top-left input only', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1', 'kept');
    for (const cell of ['B1', 'A2', 'B2']) setInput(workbook, cell, 'removed');
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'B2'), how: 'all' });
    expect(workbook.merges(sheet)).toEqual([range('A1', 'B2')]);
    expect(inputOf(workbook, 'A1')).toBe('kept');
    for (const cell of ['B1', 'A2', 'B2']) expect(inputOf(workbook, cell)).toBeUndefined();
    expect(refusedWith(() => setInput(workbook, 'B1', 'x'))).toBe('invalid_merge');
    expect(inputOf(workbook, 'B1')).toBeUndefined();
    setInput(workbook, 'A1', 'changed');
    expect(inputOf(workbook, 'A1')).toBe('changed');
  });

  test('merging horizontally or vertically makes one merge per row or column', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const cell of ['A1', 'B1', 'C1', 'A2', 'B2', 'C2']) setInput(workbook, cell, cell);
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'C2'), how: 'horizontally' });
    expect(workbook.merges(sheet)).toEqual([range('A1', 'C1'), range('A2', 'C2')]);
    // The first cell of each row (A1, A2) is kept.
    expect(workbook.cells(sheet).map((cell) => cell.input)).toEqual(['A1', 'A2']);
    workbook.apply({ type: 'unmerge', sheet, range: range('A1', 'C2') });
    for (const cell of ['B1', 'C1', 'B2', 'C2']) setInput(workbook, cell, cell);
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'C2'), how: 'vertically' });
    expect(workbook.merges(sheet)).toEqual([
      range('A1', 'A2'),
      range('B1', 'B2'),
      range('C1', 'C2'),
    ]);
    // This time the first cell of each column (A1, B1, C1) is kept.
    expect(workbook.cells(sheet).map((cell) => cell.input)).toEqual(['A1', 'B1', 'C1']);
  });

  test('a merge partly over another is refused; one over others whole replaces them', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'merge', sheet, range: range('C3', 'D4'), how: 'all' });
    workbook.apply({ type: 'merge', sheet, range: range('B2', 'C2'), how: 'all' });
    setInput(workbook, 'B2', 'kept until replaced');
    expect(
      refusedWith(() =>
        workbook.apply({ type: 'merge', sheet, range: range('A1', 'B2'), how: 'all' }),
      ),
    ).toBe('invalid_merge');
    // Listed by top-left cell, not in the order the merges were added.
    expect(workbook.merges(sheet)).toEqual([range('B2', 'C2'), range('C3', 'D4')]);
    expect(inputOf(workbook, 'B2')).toBe('kept until replaced');
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'D4'), how: 'all' });
    expect(workbook.merges(sheet)).toEqual([range('A1', 'D4')]);
    expect(inputOf(workbook, 'B2')).toBeUndefined();
    setInput(workbook, 'F6', 'one cell');
    workbook.apply({ type: 'merge', sheet, range: range('F6'), how: 'all' });
    expect(workbook.merges(sheet)).toEqual([range('A1', 'D4')]);
    expect(inputOf(workbook, 'F6')).toBe('one cell');
  });

  test('a request strictly inside a merge does nothing; the whole range can be split', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1', 'kept');
    const existing = range('A1', 'B2');
    workbook.apply({ type: 'merge', sheet, range: existing, how: 'all' });
    workbook.apply({ type: 'merge', sheet, range: range('A2', 'B2'), how: 'all' });
    workbook.apply({ type: 'merge', sheet, range: range('B2'), how: 'all' });
    expect(workbook.merges(sheet)).toEqual([existing]);
    expect(inputOf(workbook, 'A1')).toBe('kept');

    workbook.apply({ type: 'merge', sheet, range: existing, how: 'horizontally' });
    // The requested range covers the old merge, although neither resulting row covers it.
    expect(workbook.merges(sheet)).toEqual([range('A1', 'B1'), range('A2', 'B2')]);
    expect(inputOf(workbook, 'A1')).toBe('kept');
  });

  test('single-cell pieces of horizontal and vertical merges are omitted', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A2', 'row 2');
    setInput(workbook, 'B3', 'column B');
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'A2'), how: 'horizontally' });
    workbook.apply({ type: 'merge', sheet, range: range('A3', 'B3'), how: 'vertically' });
    expect(workbook.merges(sheet)).toEqual([]);
    expect(inputOf(workbook, 'A2')).toBe('row 2');
    expect(inputOf(workbook, 'B3')).toBe('column B');
  });

  test('unmerging undoes every merge the range touches', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1', 'left');
    setInput(workbook, 'D1', 'right');
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'B2'), how: 'all' });
    workbook.apply({ type: 'merge', sheet, range: range('D1', 'E2'), how: 'all' });
    workbook.apply({ type: 'merge', sheet, range: range('G1', 'H1'), how: 'all' });
    // B2:D2 touches both two-row merges, but not G1:H1.
    workbook.apply({ type: 'unmerge', sheet, range: range('B2', 'D2') });
    expect(workbook.merges(sheet)).toEqual([range('G1', 'H1')]);
    expect(inputOf(workbook, 'A1')).toBe('left');
    expect(inputOf(workbook, 'D1')).toBe('right');
  });
});

/** Every sheet has Excel's 1,048,576 rows and 16,384 columns (A to XFD). */
const ROWS = 1_048_576;
const COLUMNS = 16_384;

/** The layout of a sheet nothing has been set on. */
const untouched = {
  rowCount: ROWS,
  columnCount: COLUMNS,
  columns: [],
  rows: [],
  frozenRows: 0,
  frozenColumns: 0,
};

/** All a sheet holds that these tests set, to check that something changed none of it. */
function contents(workbook: Workbook, sheet: string) {
  return {
    cells: workbook.cells(sheet),
    formats: workbook.formats(sheet),
    borders: workbook.borders(sheet),
    merges: workbook.merges(sheet),
    tables: workbook.tables(sheet),
    layout: workbook.layout(sheet),
  };
}

describe('[SHEETS-MODEL-004] rows and columns', () => {
  test('widths, heights, hidden ones and frozen ones are what is set', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    expect(workbook.layout(sheet)).toEqual(untouched);
    workbook.apply({ type: 'setColumnWidth', sheet, start: 1, end: 2, width: 150 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 0, end: 0, height: 40 });
    workbook.apply({ type: 'hideColumns', sheet, start: 2, end: 3 });
    workbook.apply({ type: 'hideRows', sheet, start: 5, end: 6 });
    workbook.apply({ type: 'freeze', sheet, rows: 1, columns: 2 });
    // Neighbours set alike are one run, `end` its last: rows 5 and 6 are both only hidden, while
    // columns 1, 2 and 3 each differ from the next.
    expect(workbook.layout(sheet)).toEqual({
      rowCount: ROWS,
      columnCount: COLUMNS,
      columns: [
        { col: 1, width: 150 },
        { col: 2, width: 150, hidden: true },
        { col: 3, hidden: true },
      ],
      rows: [
        { row: 0, height: 40 },
        { row: 5, end: 6, hidden: true },
      ],
      frozenRows: 1,
      frozenColumns: 2,
    });

    workbook.apply({ type: 'showColumns', sheet, start: 0, end: 10 });
    workbook.apply({ type: 'showRows', sheet, start: 5, end: 5 });
    workbook.apply({ type: 'freeze', sheet, rows: 0, columns: 0 });
    // Shown again, columns 1 and 2 are alike: one run.
    expect(workbook.layout(sheet)).toEqual({
      rowCount: ROWS,
      columnCount: COLUMNS,
      columns: [{ col: 1, end: 2, width: 150 }],
      rows: [
        { row: 0, height: 40 },
        { row: 6, hidden: true },
      ],
      frozenRows: 0,
      frozenColumns: 0,
    });
  });

  test('the endpoints for sizes and the maximum freeze counts are accepted', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'setColumnWidth', sheet, start: 1, end: 1, width: 2000 });
    workbook.apply({ type: 'setColumnWidth', sheet, start: 0, end: 0, width: 2 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 1, end: 1, height: 2000 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 0, end: 0, height: 2 });
    workbook.apply({ type: 'freeze', sheet, rows: 100, columns: 100 });
    // Although index 1 was set first, the layout lists index 0 first.
    expect(workbook.layout(sheet)).toEqual({
      rowCount: ROWS,
      columnCount: COLUMNS,
      columns: [
        { col: 0, width: 2 },
        { col: 1, width: 2000 },
      ],
      rows: [
        { row: 0, height: 2 },
        { row: 1, height: 2000 },
      ],
      frozenRows: 100,
      frozenColumns: 100,
    });
  });

  test('sizes and freezing out of their bounds are refused without changing the layout', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const op of [
      { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 1 },
      { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 2001 },
      { type: 'setColumnWidth', sheet, start: 0, end: 0, width: 2.5 },
      { type: 'setColumnWidth', sheet, start: 2, end: 1, width: 100 },
      { type: 'setRowHeight', sheet, start: 0, end: 0, height: 1 },
      { type: 'setRowHeight', sheet, start: 0, end: 0, height: 2001 },
      { type: 'setRowHeight', sheet, start: 0, end: 0, height: 2.5 },
      { type: 'hideRows', sheet, start: 2, end: 1 },
      // Index 16,384 is the 16,385th column, and 1,048,576 the 1,048,577th row: past the last.
      { type: 'hideColumns', sheet, start: 16_384, end: 16_384 },
      { type: 'hideRows', sheet, start: 1_048_575, end: 1_048_576 },
      { type: 'freeze', sheet, rows: 101, columns: 2 },
      { type: 'freeze', sheet, rows: 2, columns: 101 },
    ] as const) {
      expect(
        refusedWith(() => workbook.apply(op)),
        op.type,
      ).toBe('out_of_bounds');
      expect(workbook.layout(sheet)).toEqual(untouched);
    }
  });
});

describe('[SHEETS-MODEL-004] a sheet has a size', () => {
  test('every sheet has 1,048,576 rows and 16,384 columns, A to XFD, and keeps them', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    expect(workbook.layout(sheet)).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });
    workbook.apply({ type: 'addSheet', id: 'new', name: 'New' });
    expect(workbook.layout('new')).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });

    // XFD1048576 is the last cell: zero-based row 1,048,575 and column 16,383.
    setInput(workbook, 'XFD1048576', 'far');
    expect(workbook.cells(sheet)).toMatchObject([{ row: 1_048_575, col: 16_383, input: 'far' }]);
    expect(workbook.layout(sheet)).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });
    // One row or column further is no cell.
    for (const [row, col] of [
      [1_048_576, 0],
      [0, 16_384],
    ] as const) {
      expect(
        refusedWith(() => workbook.apply({ type: 'setCell', sheet, row, col, input: 'x' })),
      ).toBe('out_of_bounds');
    }
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy' });
    expect(workbook.layout('copy')).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });
    expect(workbook.layout(sheet)).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });
  });

  test('a format, a border and a merge fit on the last row and column, and the size stays', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    // XFD is column index 16,383.
    workbook.apply({ type: 'setFormat', sheet, range: range('XFD1'), format: { bold: true } });
    expect(workbook.format(sheet, 0, 16_383)).toEqual({ bold: true });

    // The bottom of A1048576 is the line at row index 1,048,576, the sheet's bottom edge; the
    // right of XFD1 is the line at column edge 16,384, its right edge.
    const border = { style: 'solid', color: '#000000' } as const;
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('A1048576'),
      borders: { bottom: border },
    });
    workbook.apply({ type: 'setBorders', sheet, range: range('XFD1'), borders: { right: border } });
    expect(workbook.borders(sheet)).toEqual({
      horizontal: [{ row: 1_048_576, col: 0, border }],
      vertical: [{ row: 0, col: 16_384, border }],
    });

    const corner = range('XFC1048575', 'XFD1048576');
    workbook.apply({ type: 'merge', sheet, range: corner, how: 'all' });
    expect(workbook.merges(sheet)).toEqual([corner]);
    expect(workbook.layout(sheet)).toEqual(untouched);
  });

  test('deleting rows and columns removes what was in them, and empty ones come in at the end', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const border = { style: 'solid', color: '#000000' } as const;
    setInput(workbook, 'A1', 'gone');
    setInput(workbook, 'C5', 'moves');
    workbook.apply({ type: 'setFormat', sheet, range: range('A2'), format: { italic: true } });
    workbook.apply({ type: 'setBorders', sheet, range: range('A2'), borders: { top: border } });
    workbook.apply({ type: 'merge', sheet, range: range('A1', 'B2'), how: 'all' });
    workbook.apply({ type: 'setColumnWidth', sheet, start: 0, end: 0, width: 50 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 1, end: 1, height: 40 });
    // The last row is taller; deleting two rows moves it up two, to index 1,048,573.
    workbook.apply({ type: 'setRowHeight', sheet, start: 1_048_575, end: 1_048_575, height: 30 });

    // Rows 1 and 2 (indexes 0 and 1) go, and with them all that was in them.
    workbook.apply({ type: 'deleteRows', sheet, start: 0, end: 1 });
    expect(workbook.cells(sheet)).toMatchObject([{ row: 2, col: 2, input: 'moves' }]);
    expect(workbook.formats(sheet)).toEqual([]);
    expect(workbook.borders(sheet)).toEqual({ horizontal: [], vertical: [] });
    expect(workbook.merges(sheet)).toEqual([]);
    expect(workbook.layout(sheet)).toEqual({
      ...untouched,
      columns: [{ col: 0, width: 50 }],
      rows: [{ row: 1_048_573, height: 30 }],
    });

    // Column A goes: C3 is B3 now, and the sheet still has 16,384 columns.
    workbook.apply({ type: 'deleteColumns', sheet, start: 0, end: 0 });
    expect(inputOf(workbook, 'B3')).toBe('moves');
    expect(workbook.layout(sheet)).toEqual({
      ...untouched,
      rows: [{ row: 1_048_573, height: 30 }],
    });

    // Every row and column can go: the sheet is empty, and keeps its size.
    workbook.apply({ type: 'deleteRows', sheet, start: 0, end: 1_048_575 });
    workbook.apply({ type: 'deleteColumns', sheet, start: 0, end: 16_383 });
    expect(workbook.cells(sheet)).toEqual([]);
    expect(workbook.layout(sheet)).toEqual(untouched);
  });

  test('widths, heights and hiding reach the last row and column, and the size stays', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    // Column index 16,383 is XFD; row index 1,048,575 the last row.
    workbook.apply({ type: 'setColumnWidth', sheet, start: 16_383, end: 16_383, width: 50 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 1_048_575, end: 1_048_575, height: 40 });
    workbook.apply({ type: 'hideRows', sheet, start: 1_048_570, end: 1_048_574 });
    workbook.apply({ type: 'hideColumns', sheet, start: 16_380, end: 16_382 });
    expect(workbook.layout(sheet)).toEqual({
      ...untouched,
      columns: [
        { col: 16_380, end: 16_382, hidden: true },
        { col: 16_383, width: 50 },
      ],
      rows: [
        { row: 1_048_570, end: 1_048_574, hidden: true },
        { row: 1_048_575, height: 40 },
      ],
    });
  });

  test('clearing at the end of the sheet, where nothing is, changes nothing', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    for (const op of [
      { type: 'setCell', sheet, row: 1_048_575, col: 0, input: '' },
      { type: 'clearFormat', sheet, range: range('XFD1', 'XFD1048576') },
      { type: 'setFormat', sheet, range: range('XFD1'), format: { bold: null } },
      { type: 'setBorders', sheet, range: range('A1048576'), borders: { bottom: null } },
      { type: 'unmerge', sheet, range: range('A1', 'XFD1048576') },
      { type: 'merge', sheet, range: range('XFD1048576'), how: 'all' },
      { type: 'showRows', sheet, start: 1_048_500, end: 1_048_575 },
      { type: 'showColumns', sheet, start: 16_300, end: 16_383 },
    ] as const) {
      workbook.apply(op);
      expect(contents(workbook, sheet), op.type).toEqual({
        cells: [],
        formats: [],
        borders: { horizontal: [], vertical: [] },
        merges: [],
        tables: [],
        layout: untouched,
      });
    }
  });

  test('clearing a range partly over what is set affects only the part inside it', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const border = { style: 'solid', color: '#000000' } as const;
    const format = { bold: true, italic: true };
    workbook.apply({ type: 'setFormat', sheet, range: range('A3', 'B4'), format });
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('D3', 'D4'),
      borders: { right: border },
    });
    setInput(workbook, 'C3', 'kept');
    workbook.apply({ type: 'merge', sheet, range: range('C3', 'D4'), how: 'all' });
    workbook.apply({ type: 'hideRows', sheet, start: 2, end: 3 });
    workbook.apply({ type: 'hideColumns', sheet, start: 2, end: 3 });

    // Each of these reaches one row or column past what was set: row 5, or column E.
    workbook.apply({ type: 'clearFormat', sheet, range: range('B4', 'B5') });
    workbook.apply({
      type: 'setFormat',
      sheet,
      range: range('A4', 'A5'),
      format: { italic: null },
    });
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('D4', 'D5'),
      borders: { right: null },
    });
    workbook.apply({ type: 'unmerge', sheet, range: range('D4', 'E5') });
    workbook.apply({ type: 'showRows', sheet, start: 3, end: 4 });
    workbook.apply({ type: 'showColumns', sheet, start: 3, end: 4 });

    // Row 3's formats stay; row 4 loses one attribute from A4 and all from B4.
    expect(workbook.formats(sheet)).toEqual([
      { row: 2, col: 0, format },
      { row: 2, col: 1, format },
      { row: 3, col: 0, format: { bold: true } },
    ]);
    // Only D3's right edge, at row index 2 and column edge 4, remains.
    expect(workbook.borders(sheet).vertical).toEqual([{ row: 2, col: 4, border }]);
    expect(workbook.merges(sheet)).toEqual([]);
    expect(inputOf(workbook, 'C3')).toBe('kept');
    // Row 3 and column C (both at index 2) are outside the show operations.
    expect(workbook.layout(sheet)).toEqual({
      ...untouched,
      rows: [{ row: 2, hidden: true }],
      columns: [{ col: 2, hidden: true }],
    });
  });

  test('freezing is at most 100 rows and 100 columns', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'freeze', sheet, rows: 2, columns: 100 });
    expect(workbook.layout(sheet)).toMatchObject({ frozenRows: 2, frozenColumns: 100 });
    for (const [rows, columns] of [
      [3, 101],
      [101, 0],
    ] as const) {
      expect(
        refusedWith(() => workbook.apply({ type: 'freeze', sheet, rows, columns })),
        `${rows} and ${columns}`,
      ).toBe('out_of_bounds');
      expect(workbook.layout(sheet)).toMatchObject({ frozenRows: 2, frozenColumns: 100 });
    }
  });

  test('inserting that would push cells, a merge or a table off the sheet is refused', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1048576', 'last row');
    workbook.apply({ type: 'merge', sheet, range: range('XFC1', 'XFD2'), how: 'all' });
    workbook.apply({
      type: 'addTable',
      sheet,
      id: 't',
      range: range('C1048575', 'D1048576'),
      name: 'T',
      hasHeader: false,
    });
    const before = contents(workbook, sheet);
    // Each would push past the edge the input on the last row (A1048576), the merge on the last
    // column (XFC1:XFD2, its two rows shifted right together) or the table on the last rows,
    // empty as it is.
    for (const op of [
      { type: 'insertRows', sheet, at: 0, count: 1 },
      { type: 'insertColumns', sheet, at: 0, count: 1 },
      { type: 'insertColumns', sheet, at: 16_383, count: 1 },
      { type: 'insertCells', sheet, range: range('A1'), shift: 'down' },
      { type: 'insertCells', sheet, range: range('C1', 'D1'), shift: 'down' },
      { type: 'insertCells', sheet, range: range('A1', 'A2'), shift: 'right' },
    ] as const) {
      expect(
        refusedWith(() => workbook.apply(op)),
        JSON.stringify(op),
      ).toBe('cells_off_sheet');
      expect(contents(workbook, sheet)).toEqual(before);
    }

    // Column B has nothing on its last row: inserting cells there pushes only empty ones off.
    setInput(workbook, 'B1', 'b');
    workbook.apply({ type: 'insertCells', sheet, range: range('B1'), shift: 'down' });
    expect(inputOf(workbook, 'B2')).toBe('b');

    // With the last row's input, merge and table gone, the empty last row and column go instead.
    setInput(workbook, 'A1048576', '');
    workbook.apply({ type: 'unmerge', sheet, range: range('XFC1', 'XFD2') });
    workbook.apply({ type: 'removeTable', table: 't' });
    workbook.apply({ type: 'insertRows', sheet, at: 0, count: 1 });
    workbook.apply({ type: 'insertColumns', sheet, at: 0, count: 1 });
    expect(inputOf(workbook, 'C3')).toBe('b');
    expect(workbook.layout(sheet)).toEqual(untouched);
  });

  test('setSheetSize takes the numbers in its limits and changes nothing, and refuses others', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const border = { style: 'solid', color: '#000000' } as const;
    setInput(workbook, 'A1', 'near');
    setInput(workbook, 'F11', 'far');
    workbook.apply({ type: 'setFormat', sheet, range: range('F11'), format: { italic: true } });
    workbook.apply({ type: 'setBorders', sheet, range: range('A11'), borders: { bottom: border } });
    workbook.apply({ type: 'merge', sheet, range: range('A9', 'A12'), how: 'all' });
    workbook.apply({ type: 'setColumnWidth', sheet, start: 5, end: 5, width: 75 });
    workbook.apply({ type: 'hideRows', sheet, start: 10, end: 10 });
    workbook.apply({ type: 'freeze', sheet, rows: 20, columns: 6 });
    const before = contents(workbook, sheet);

    // Both ends of its limits, and sizes smaller and larger than what is set: nothing is cut or
    // added.
    for (const [rows, columns] of [
      [1, 1],
      [10, 5],
      [2000, 30],
      [1_048_576, 16_384],
    ] as const) {
      workbook.apply({ type: 'setSheetSize', sheet, rows, columns });
      expect(contents(workbook, sheet), `${rows} by ${columns}`).toEqual(before);
    }

    for (const [rows, columns] of [
      [0, 5],
      [10, 0],
      [1_048_577, 5],
      [10, 16_385],
    ] as const) {
      expect(
        refusedWith(() => workbook.apply({ type: 'setSheetSize', sheet, rows, columns })),
        `${rows} by ${columns}`,
      ).toBe('out_of_bounds');
      expect(contents(workbook, sheet)).toEqual(before);
    }
  });
});

describe('[SHEETS-MODEL-005] sheets', () => {
  test('every sheet there is yet is a grid: added, copied, or opened from its file', () => {
    using workbook = Workbook.create();
    workbook.apply({ type: 'addSheet', id: 'sheet-2', name: 'Sheet2' });
    workbook.apply({ type: 'duplicateSheet', sheet: 'sheet-2', id: 'sheet-3' });
    expect(workbook.sheets().map((s) => s.kind)).toEqual(['sheet', 'sheet', 'sheet']);
    using opened = Workbook.fromJson(workbook.toJson());
    expect(opened.sheets().map((s) => s.kind)).toEqual(['sheet', 'sheet', 'sheet']);
  });

  test('a sheet has a colour and can be hidden, but not the last shown one', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    expect(workbook.sheets()[0]).toEqual({
      id: sheet,
      name: 'Sheet1',
      kind: 'sheet',
      color: null,
      hidden: false,
    });
    workbook.apply({ type: 'setSheetColor', sheet, color: '#C8571B' });
    expect(workbook.sheets()[0]).toMatchObject({ color: '#c8571b', hidden: false });
    workbook.apply({ type: 'addSheet', id: 's2', name: 'Two' });
    workbook.apply({ type: 'hideSheet', sheet });
    expect(workbook.sheets()[0]).toMatchObject({ color: '#c8571b', hidden: true });
    expect(refusedWith(() => workbook.apply({ type: 'hideSheet', sheet: 's2' }))).toBe(
      'last_visible_sheet',
    );
    expect(workbook.sheets().map((s) => s.hidden)).toEqual([true, false]);
    workbook.apply({ type: 'showSheet', sheet });
    expect(
      refusedWith(() => workbook.apply({ type: 'setSheetColor', sheet, color: '#gg0000' })),
    ).toBe('invalid_format');
    expect(workbook.sheets()[0]).toMatchObject({ color: '#c8571b', hidden: false });
    workbook.apply({ type: 'setSheetColor', sheet, color: null });
    expect(workbook.sheets()[0]).toMatchObject({ color: null, hidden: false });
  });

  test('cannot remove the only visible sheet, even if hidden sheets remain', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    expect(refusedWith(() => workbook.apply({ type: 'removeSheet', sheet }))).toBe(
      'last_visible_sheet',
    );
    workbook.apply({ type: 'addSheet', id: 'other', name: 'Other' });
    workbook.apply({ type: 'hideSheet', sheet: 'other' });
    const before = workbook.sheets();
    expect(refusedWith(() => workbook.apply({ type: 'removeSheet', sheet }))).toBe(
      'last_visible_sheet',
    );
    expect(workbook.sheets()).toEqual(before);
    workbook.apply({ type: 'removeSheet', sheet: 'other' });
    expect(workbook.sheets().map((s) => s.id)).toEqual([sheet]);
  });

  test('a sheet moves to a place among the others', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'addSheet', id: 's2', name: 'Two' });
    workbook.apply({ type: 'addSheet', id: 's3', name: 'Three' });
    workbook.apply({ type: 'moveSheet', sheet, to: 2 });
    expect(workbook.sheets().map((s) => s.name)).toEqual(['Two', 'Three', 'Sheet1']);
    workbook.apply({ type: 'moveSheet', sheet: 's3', to: 0 });
    expect(workbook.sheets().map((s) => s.name)).toEqual(['Three', 'Two', 'Sheet1']);
    expect(refusedWith(() => workbook.apply({ type: 'moveSheet', sheet, to: 3 }))).toBe(
      'out_of_bounds',
    );
    expect(workbook.sheets().map((s) => s.name)).toEqual(['Three', 'Two', 'Sheet1']);
  });

  test('a copy goes right after the source with the given ID and first available name', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'addSheet', id: 's2', name: 'After' });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy1' });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy2' });
    // The first copy claims the unnumbered name, so the next is 2 and goes before it.
    expect(workbook.sheets().map((s) => [s.id, s.name])).toEqual([
      [sheet, 'Sheet1'],
      ['copy2', 'Copy of Sheet1 2'],
      ['copy1', 'Copy of Sheet1'],
      ['s2', 'After'],
    ]);
  });

  test('copy names skip collisions regardless of case and fill a gap', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'addSheet', id: 'lower', name: 'copy of sheet1' });
    workbook.apply({ type: 'addSheet', id: 'upper', name: 'COPY OF SHEET1 2' });
    workbook.apply({ type: 'addSheet', id: 'four', name: 'Copy of Sheet1 4' });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy' });
    // The unnumbered name and 2 are taken, but 3 is free even with 4 present.
    expect(workbook.sheets()[1]).toEqual({
      id: 'copy',
      name: 'Copy of Sheet1 3',
      kind: 'sheet',
      color: null,
      hidden: false,
    });
  });

  test('a copy name longer than 31 characters is cut from the end of the source name', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    const name = 'abcdefghijklmnopqrstuvwxyz01234';
    expect(name).toHaveLength(31);
    workbook.apply({ type: 'renameSheet', sheet, name });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy1' });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy2' });
    // `Copy of ` is 8 characters: 31 - 8 = 23 of the name are left, and 21 with ` 2` after.
    const [, second, third] = workbook.sheets().map((s) => s.name);
    expect(second).toBe('Copy of abcdefghijklmnopqrstu 2');
    expect(third).toBe('Copy of abcdefghijklmnopqrstuvw');
    expect(second).toHaveLength(31);
    expect(third).toHaveLength(31);
  });

  test('a cut copy name does not end with an apostrophe', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    // 20 letters, three apostrophes, and 8 digits: 31 characters.
    const name = "abcdefghijklmnopqrst'''12345678";
    expect(name).toHaveLength(31);
    workbook.apply({ type: 'renameSheet', sheet, name });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy1' });
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy2' });
    // The 23-character prefix ends in three apostrophes and the 21-character prefix
    // before ` 2` ends in one. Strip all of them, retaining 20 letters for both names.
    expect(workbook.sheets().map((s) => s.name)).toEqual([
      name,
      'Copy of abcdefghijklmnopqrst 2',
      'Copy of abcdefghijklmnopqrst',
    ]);
  });

  test('a copy gets all of the source data but is shown even if its source is hidden', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    workbook.apply({ type: 'addSheet', id: 's2', name: 'After' });
    setInput(workbook, 'A1', 'hello');
    workbook.apply({ type: 'setFormat', sheet, range: range('A2'), format: { bold: true } });
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('A1'),
      borders: { top: { style: 'dotted', color: '#000000' } },
    });
    workbook.apply({ type: 'merge', sheet, range: range('B1', 'C1'), how: 'all' });
    workbook.apply({ type: 'setColumnWidth', sheet, start: 0, end: 0, width: 50 });
    workbook.apply({ type: 'setRowHeight', sheet, start: 0, end: 0, height: 60 });
    workbook.apply({ type: 'hideColumns', sheet, start: 1, end: 1 });
    workbook.apply({ type: 'hideRows', sheet, start: 1, end: 1 });
    workbook.apply({ type: 'freeze', sheet, rows: 1, columns: 1 });
    workbook.apply({ type: 'setSheetSize', sheet, rows: 20, columns: 4 });
    workbook.apply({ type: 'setSheetColor', sheet, color: '#2b62c8' });
    workbook.apply({ type: 'hideSheet', sheet });

    const source = {
      cells: workbook.cells(sheet),
      formats: workbook.formats(sheet),
      borders: workbook.borders(sheet),
      merges: workbook.merges(sheet),
      layout: workbook.layout(sheet),
    };
    workbook.apply({ type: 'duplicateSheet', sheet, id: 'copy' });
    for (const id of [sheet, 'copy']) {
      expect(workbook.cells(id)).toEqual(source.cells);
      expect(workbook.formats(id)).toEqual(source.formats);
      expect(workbook.borders(id)).toEqual(source.borders);
      expect(workbook.merges(id)).toEqual(source.merges);
      expect(workbook.layout(id)).toEqual(source.layout);
    }
    expect(workbook.sheets().find((s) => s.id === 'copy')).toMatchObject({
      color: '#2b62c8',
      hidden: false,
    });
    expect(workbook.sheets().find((s) => s.id === sheet)).toMatchObject({ hidden: true });
  });
});

describe('[SHEETS-MODEL-006] kept', () => {
  test('everything comes back the same from the file', () => {
    using workbook = Workbook.create();
    const sheet = first(workbook);
    setInput(workbook, 'A1', 'x');
    workbook.apply({
      type: 'setFormat',
      sheet,
      range: range('A1', 'B2'),
      format: { bold: true, numberFormat: { kind: 'percent' }, rotation: 'vertical' },
    });
    workbook.apply({
      type: 'setBorders',
      sheet,
      range: range('A1'),
      borders: { top: { style: 'dashed', color: '#ff0000' } },
    });
    workbook.apply({ type: 'merge', sheet, range: range('C1', 'D2'), how: 'all' });
    workbook.apply({ type: 'setRowHeight', sheet, start: 3, end: 3, height: 60 });
    workbook.apply({ type: 'setColumnWidth', sheet, start: 3, end: 3, width: 120 });
    workbook.apply({ type: 'hideRows', sheet, start: 6, end: 6 });
    workbook.apply({ type: 'hideColumns', sheet, start: 6, end: 6 });
    workbook.apply({ type: 'freeze', sheet, rows: 2, columns: 1 });
    workbook.apply({ type: 'addSheet', id: 's2', name: 'Two' });
    setInput(workbook, 'B3', 'other sheet', 's2');
    // Runs: rows 5 to 10 hidden, and every column of the sheet one width.
    workbook.apply({ type: 'hideRows', sheet: 's2', start: 4, end: 9 });
    workbook.apply({ type: 'setColumnWidth', sheet: 's2', start: 0, end: 16_383, width: 80 });
    workbook.apply({ type: 'setSheetColor', sheet: 's2', color: '#123456' });
    workbook.apply({ type: 'hideSheet', sheet: 's2' });
    workbook.apply({ type: 'moveSheet', sheet: 's2', to: 0 });

    using opened = Workbook.fromJson(workbook.toJson());
    // Compare workbook state, including the sheet order, rather than JSON bytes.
    expect(opened.sheets()).toEqual(workbook.sheets());
    for (const id of [sheet, 's2']) {
      expect(opened.cells(id)).toEqual(workbook.cells(id));
      expect(opened.formats(id)).toEqual(workbook.formats(id));
      expect(opened.borders(id)).toEqual(workbook.borders(id));
      expect(opened.merges(id)).toEqual(workbook.merges(id));
      expect(opened.layout(id)).toEqual(workbook.layout(id));
    }
  });

  test('newly written files have a new version', () => {
    using workbook = Workbook.create();
    // This change wrote version 2; links, comments, filters, tables and charts made it 3, chart options 4,
    // date conditions counted from today 5, and Home formatting and annotations 6, Insert objects 7, Layout and Formula settings 8, Data rules and outlines 9, Excel rules, scoped names and fitted pages 10, relative names 11, print titles, headers and footers 12, turned drawings, pivot value options and table slicers 13, sheets at Excel's size with runs of rows and columns 14, and sheet components 15.
    expect(JSON.parse(workbook.toJson())).toMatchObject({
      format: 'usual-office/workbook',
      version: 15,
    });
  });

  test('a file of the version before opens, with nothing of this set', () => {
    const v1 = readFileSync(
      new URL('../../crates/core/tests/fixtures/v1.json', import.meta.url),
      'utf8',
    );
    using opened = Workbook.fromJson(v1);
    expect(opened.sheets()).toEqual([
      { id: 'sheet-1', name: 'Budget', kind: 'sheet', color: null, hidden: false },
      { id: 'b2c3', name: 'Notes', kind: 'sheet', color: null, hidden: false },
    ]);
    for (const id of ['sheet-1', 'b2c3']) {
      expect(opened.formats(id)).toEqual([]);
      expect(opened.borders(id)).toEqual({ horizontal: [], vertical: [] });
      expect(opened.merges(id)).toEqual([]);
      // Sheets of every earlier version open at Excel's size.
      expect(opened.layout(id)).toEqual(untouched);
    }
    expect(inputOf(opened, 'B2', 'sheet-1')).toBe('1200');
    expect(inputOf(opened, 'C5', 'b2c3')).toBe('=A1 stays text');
  });

  test('a v1 file retains inputs beyond the size sheets used to start at', () => {
    // This is the original writer's output for a workbook with one input at AC1003, past the
    // 1000 rows and 26 columns sheets once started with.
    const v1 =
      '{"format":"usual-office/workbook","version":1,"sheets":[{"id":"sheet-1","name":"Sheet1","cells":[{"row":1002,"col":28,"input":"from v1"}]}]}';
    using opened = Workbook.fromJson(v1);
    expect(inputOf(opened, 'AC1003')).toBe('from v1');
    expect(opened.layout(first(opened))).toMatchObject({ rowCount: ROWS, columnCount: COLUMNS });
  });
});
