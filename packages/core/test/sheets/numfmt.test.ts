import { describe, expect, test } from 'vitest';

import {
  changeDecimals,
  formatNumber,
  isValidNumberFormat,
  numberFormatPattern,
  Workbook,
} from '@usual-office/core/sheets';

describe('number formats through the wasm engine', () => {
  test('a typed number is read, kept and shown as Sheets does', () => {
    using workbook = Workbook.create();
    const id = workbook.sheets()[0]?.id ?? '';
    workbook.apply({ type: 'setCell', sheet: id, row: 0, col: 0, input: '$1,234.50' });
    workbook.apply({ type: 'setCell', sheet: id, row: 1, col: 0, input: '12%' });
    expect(workbook.cells(id)).toEqual([
      {
        row: 0,
        col: 0,
        input: '1234.5',
        value: { type: 'number', value: 1234.5 },
        display: '$1,234.50',
        formattedNumber: true,
      },
      {
        row: 1,
        col: 0,
        input: '12%',
        value: { type: 'number', value: 0.12 },
        display: '12%',
        formattedNumber: true,
      },
    ]);
    expect(workbook.format(id, 0, 0)).toEqual({ numberFormat: { kind: 'currency' } });
  });

  test('a colour comes with the display text', () => {
    using workbook = Workbook.create();
    const id = workbook.sheets()[0]?.id ?? '';
    workbook.apply({ type: 'setCell', sheet: id, row: 0, col: 0, input: '-2' });
    const range = { startRow: 0, startCol: 0, endRow: 0, endCol: 0 };
    const numberFormat = { kind: 'custom', pattern: '0;[Red](0)' } as const;
    workbook.apply({ type: 'setFormat', sheet: id, range, format: { numberFormat } });
    expect(workbook.cells(id)[0]).toMatchObject({ display: '(2)', color: '#ff0000' });
  });

  test('numbers, patterns and decimal places', () => {
    expect(formatNumber(1000.12, { kind: 'currency' })).toEqual({ text: '$1,000.12' });
    expect(formatNumber(1 / 3)).toEqual({ text: '0.3333333333' });
    expect(numberFormatPattern({ kind: 'percent' })).toBe('0.00%');
    expect(numberFormatPattern({ kind: 'automatic' })).toBeUndefined();
    expect(isValidNumberFormat('#,##0.00')).toBe(true);
    expect(isValidNumberFormat('"open')).toBe(false);
    expect(changeDecimals(undefined, { type: 'number', value: 5 }, true)).toEqual({
      kind: 'number',
      pattern: '0.0',
    });
    expect(changeDecimals({ kind: 'date' }, { type: 'number', value: 5 }, true)).toBeUndefined();
  });
});
