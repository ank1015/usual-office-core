import { Workbook } from '@usual-office/core';
import { describe, expect, test } from 'vitest';

import {
  IN_EDIT_MODE,
  namedRange,
  NOT_ACTING,
  rangeText,
  refusal,
  VIEW_ONLY,
  writeOps,
} from './pageWrites.ts';

function workbook() {
  const wb = Workbook.create();
  const sheet = wb.sheets()[0]?.id ?? '';
  wb.apply({ type: 'addSheet', id: 's2', name: 'My data' });
  wb.apply({ type: 'addTab', id: 'p1', name: 'Page1', kind: 'html' });
  return { wb, sheet, host: { workbook: wb, sheets: wb.sheets() } };
}

const one = (row: number, col: number) => ({
  startRow: row,
  startCol: col,
  endRow: row,
  endCol: col,
});

describe("a page's changes to cells", () => {
  test('an address names a sheet: not nothing, nor a page', () => {
    const { wb, sheet, host } = workbook();
    using _ = wb;
    expect(namedRange(host, 'Sheet1!B2')).toEqual({ sheet, range: one(1, 1) });
    expect(namedRange(host, "'My data'!A1:B3").sheet).toBe('s2');
    expect(() => namedRange(host, 'B2')).toThrow(
      'Name the sheet, as in Sheet1!B2: a page has no cells',
    );
    expect(() => namedRange(host, 'Page1!A1')).toThrow(
      'Page1 is a page, which has no cells: name a sheet',
    );
    expect(() => namedRange(host, 'Nowhere!A1')).toThrow('Invalid cell or range reference');
  });

  test('each call is operations, and the cells they change', () => {
    const { wb, sheet, host } = workbook();
    using _ = wb;
    const request = { kind: 'request', id: 1 } as const;
    expect(
      writeOps(host, { ...request, method: 'setCell', address: 'Sheet1!B2', input: '42' }),
    ).toEqual({
      ops: [{ type: 'setCell', sheet, row: 1, col: 1, input: '42' }],
      changed: [{ sheet, range: one(1, 1) }],
    });
    const many = writeOps(host, {
      ...request,
      method: 'setCells',
      edits: [
        { cell: 'Sheet1!A1', input: 'x' },
        { cell: "'My data'!A2", input: 'y' },
      ],
    });
    expect(many.ops).toHaveLength(2);
    expect(many.changed.map((c) => c.sheet)).toEqual([sheet, 's2']);
    expect(() =>
      writeOps(host, {
        ...request,
        method: 'setCells',
        edits: [{ cell: 'A1', input: 'x' }],
      }),
    ).toThrow('Name the sheet');
    expect(
      writeOps(host, { ...request, method: 'clearRange', address: 'Sheet1!A1:B2' }).ops,
    ).toEqual([
      { type: 'clearCells', sheet, ranges: [{ startRow: 0, startCol: 0, endRow: 1, endCol: 1 }] },
    ]);
  });

  test('refused to viewers, in Edit mode, and when no one acted', () => {
    expect(refusal({ edit: false, viewOnly: false, acting: true })).toBeUndefined();
    expect(refusal({ edit: false, viewOnly: true, acting: true })).toBe(VIEW_ONLY);
    expect(refusal({ edit: true, viewOnly: false, acting: true })).toBe(IN_EDIT_MODE);
    expect(refusal({ edit: false, viewOnly: false, acting: false })).toBe(NOT_ACTING);
  });

  test('a range is named as a page names it', () => {
    const { wb, sheet, host } = workbook();
    using _ = wb;
    expect(rangeText(host.sheets, { sheet, range: one(1, 1) })).toBe('Sheet1!B2');
    expect(
      rangeText(host.sheets, {
        sheet: 's2',
        range: { startRow: 1, startCol: 1, endRow: 8, endCol: 2 },
      }),
    ).toBe("'My data'!B2:C9");
  });
});
