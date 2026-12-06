import { describe, expect, test } from 'vitest';

import { CoreError, fromA1, toA1, Workbook, workbookFileVersion } from '@usual-office/core/sheets';

/** What `fn` threw: it must throw. */
function refused(fn: () => void): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('it was not refused');
}

/** The code of the error reading an address gives. */
const code = (address: string) => (refused(() => fromA1(address)) as CoreError).code;

describe('a workbook through the wasm engine', () => {
  test('takes operations, and lists its cells with their values', () => {
    using workbook = Workbook.create();
    const [sheet] = workbook.sheets();
    expect(sheet?.name).toBe('Sheet1');
    const id = sheet?.id ?? '';

    workbook.apply({ type: 'setCell', sheet: id, row: 1, col: 0, input: '42' });
    workbook.apply({ type: 'setCell', sheet: id, row: 0, col: 0, input: 'Total' });

    expect(workbook.cells(id)).toEqual([
      { row: 0, col: 0, input: 'Total', value: { type: 'text', value: 'Total' }, display: 'Total' },
      { row: 1, col: 0, input: '42', value: { type: 'number', value: 42 }, display: '42' },
    ]);
  });

  test('comes back from its file the same', () => {
    using workbook = Workbook.create();
    workbook.apply({ type: 'addSheet', id: 'two', name: 'Two' });
    workbook.apply({ type: 'setCell', sheet: 'two', row: 3, col: 2, input: 'TRUE' });
    const json = workbook.toJson();

    using opened = Workbook.fromJson(json);
    expect(opened.sheets()).toEqual(workbook.sheets());
    expect(opened.cells('two')).toEqual(workbook.cells('two'));
    expect(JSON.parse(json)).toMatchObject({
      format: 'usual-office/workbook',
      version: workbookFileVersion(),
    });
  });

  test('refuses what it cannot do with a CoreError that says its code', () => {
    using workbook = Workbook.create();

    const unknown = refused(() =>
      workbook.apply({ type: 'setCell', sheet: 'nope', row: 0, col: 0, input: 'x' }),
    );
    expect(unknown).toBeInstanceOf(CoreError);
    expect((unknown as CoreError).code).toBe('unknown_sheet');

    const last = refused(() =>
      workbook.apply({ type: 'removeSheet', sheet: workbook.sheets()[0]?.id ?? '' }),
    );
    expect((last as CoreError).code).toBe('last_visible_sheet');

    const newer = refused(() =>
      Workbook.fromJson(
        JSON.stringify({ format: 'usual-office/workbook', version: 999, sheets: [] }),
      ),
    );
    expect((newer as CoreError).code).toBe('newer_file');

    // Not an operation at all: what JavaScript can send that the types would not allow.
    const malformed = refused(() => workbook.apply({ type: 'explode' } as never));
    expect(malformed).toBeInstanceOf(CoreError);
  });

  test('turns addresses into cells and back', () => {
    expect(toA1(0, 0)).toBe('A1');
    expect(toA1(9, 27)).toBe('AB10');
    expect(fromA1('ab10')).toEqual({ row: 9, col: 27 });
    expect(() => fromA1('10AB')).toThrow(CoreError);
  });

  test('refuses addresses with the codes the engine gives', () => {
    // A row number past u32 is not an address at all; one within it but past the sheet is
    // outside it.
    expect(code('A4294967296')).toBe('invalid_address');
    expect(code('A99999999999999999999')).toBe('invalid_address');
    expect(code('A4294967295')).toBe('out_of_bounds');
    expect(code('A1048577')).toBe('out_of_bounds');
    expect(code('XFE1')).toBe('out_of_bounds');
    expect(code('A01')).toBe('invalid_address');
    expect(code('ABCD1')).toBe('invalid_address');
    expect(fromA1('XFD1048576')).toEqual({ row: 1_048_575, col: 16_383 });
  });
});

test('the sheet model reads use the same CoreError boundary', () => {
  using workbook = Workbook.create();
  for (const read of [
    () => workbook.format('missing', 0, 0),
    () => workbook.formats('missing'),
    () => workbook.borders('missing'),
    () => workbook.merges('missing'),
    () => workbook.layout('missing'),
  ]) {
    expect(refused(read)).toMatchObject({ name: 'CoreError', code: 'unknown_sheet' });
  }
  for (const col of [-1, 1.5, 2 ** 32]) {
    expect(refused(() => workbook.format('sheet-1', 0, col))).toMatchObject({
      name: 'CoreError',
      code: 'out_of_bounds',
    });
  }
});

test('reopening a workbook keeps the exact fractional format values', () => {
  using workbook = Workbook.create();
  const range = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
  const format = { fontSize: 12.1 + 0.2, rotation: -(12.1 + 0.2) };
  workbook.apply({ type: 'setFormat', sheet: 'sheet-1', range, format });
  using opened = Workbook.fromJson(workbook.toJson());
  expect(opened.format('sheet-1', 0, 0)).toEqual(format);
});

function singleCellRange(row: number, col: number) {
  return { startRow: row, endRow: row, startCol: col, endCol: col };
}

test('clearing outer borders from the adjacent cells removes them, and the sheet keeps its size', () => {
  using workbook = Workbook.create();
  const sheet = 'sheet-1';
  const border = { style: 'solid', color: '#000000' } as const;
  // Every sheet has Excel's size: asking for one cell leaves it so.
  workbook.apply({ type: 'setSheetSize', sheet, rows: 1, columns: 1 });
  workbook.apply({
    type: 'setBorders',
    sheet,
    range: singleCellRange(0, 0),
    borders: { bottom: border, right: border },
  });
  workbook.apply({
    type: 'setBorders',
    sheet,
    range: singleCellRange(1, 0),
    borders: { top: null },
  });
  workbook.apply({
    type: 'setBorders',
    sheet,
    range: singleCellRange(0, 1),
    borders: { left: null },
  });
  expect(workbook.borders(sheet)).toEqual({ horizontal: [], vertical: [] });
  expect(workbook.layout(sheet)).toMatchObject({ rowCount: 1_048_576, columnCount: 16_384 });
});

test('formulas in a v1 file are evaluated, and recalculate on edit and reopen', () => {
  const sheet = 'sheet-1';
  using blank = Workbook.create();
  using workbook = Workbook.fromJson(
    JSON.stringify({
      format: 'usual-office/workbook',
      version: 1,
      sheets: [
        {
          ...JSON.parse(blank.toJson()).sheets[0],
          id: sheet,
          name: 'Sheet1',
          cells: [
            { row: 0, col: 0, input: '1' },
            { row: 0, col: 1, input: '=A1+2' },
          ],
        },
      ],
    }),
  );
  expect(workbook.cells(sheet)[1]).toMatchObject({
    input: '=A1+2',
    value: { type: 'number', value: 3 },
  });
  workbook.apply({ type: 'setCell', sheet, row: 0, col: 0, input: '5' });
  const updated = workbook.cells(sheet);
  expect(updated[1]?.value).toEqual({ type: 'number', value: 7 });
  using opened = Workbook.fromJson(workbook.toJson());
  expect(opened.cells(sheet)).toEqual(updated);
});
