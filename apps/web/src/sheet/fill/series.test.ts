import type { CellFormat } from '@usual-office/core/sheets';
import { describe, expect, test } from 'vitest';

import { fillLine, type FillMode, type LineCell } from './series.ts';

const SERIES: FillMode = { series: true };

function cell(input: string, format?: CellFormat): LineCell {
  if (input === '') return undefined;
  const n = Number(input);
  const value =
    input.startsWith('=') || Number.isNaN(n)
      ? ({ type: 'text', value: input } as const)
      : ({ type: 'number', value: n } as const);
  return { input, value, format };
}

/** The next `count` cells after the line (or, with `before`, the ones before it, nearest first). */
function fill(inputs: (string | LineCell)[], count: number, mode = SERIES, before = false) {
  const line = inputs.map((i) => (typeof i === 'string' ? cell(i) : i));
  const places = Array.from({ length: count }, (_, i) => (before ? -1 - i : line.length + i));
  return fillLine(line, places, mode, (input, offset) => `${input}@${offset}`);
}

const DATE: CellFormat = { numberFormat: { kind: 'date' } };
const date = (serial: number): LineCell => ({
  input: String(serial),
  value: { type: 'number', value: serial },
  format: DATE,
});
// 1 January 2027 and others, as days from 30 December 1899.
const JAN_1_2027 = 46388;
const JAN_31_2027 = JAN_1_2027 + 30;
const FEB_28_2027 = JAN_1_2027 + 58;

describe('filling a series', () => {
  test('one number is copied; Ctrl counts it on', () => {
    expect(fill(['5'], 3)).toEqual(['5', '5', '5']);
    expect(fill(['5'], 3, { series: true, toggle: true })).toEqual(['6', '7', '8']);
  });

  test('several numbers continue their linear trend; Ctrl copies them', () => {
    expect(fill(['1', '3'], 3)).toEqual(['5', '7', '9']);
    expect(fill(['0.1', '0.2'], 2)).toEqual(['0.3', '0.4']);
    expect(fill(['10', '20', '30'], 2, SERIES, true)).toEqual(['0', '-10']);
    expect(fill(['1', '2', '4'], 1)).toEqual(['5.33333333333333']);
    expect(fill(['1', '3'], 3, { series: true, toggle: true })).toEqual(['1', '3', '1']);
  });

  test('text with a number at its end counts it on, its zeros kept', () => {
    expect(fill(['Item 1'], 2)).toEqual(['Item 2', 'Item 3']);
    expect(fill(['Item 1', 'Item 3'], 2)).toEqual(['Item 5', 'Item 7']);
    expect(fill(['A009'], 2)).toEqual(['A010', 'A011']);
    expect(fill(['Q1 total'], 1)).toEqual(['Q2 total']);
    expect(fill(['Item 2'], 3, SERIES, true)).toEqual(['Item 1', 'Item 0', 'Item 1']);
  });

  test('weekday and month names go on, in their case', () => {
    expect(fill(['Mon'], 3)).toEqual(['Tue', 'Wed', 'Thu']);
    expect(fill(['Friday'], 3)).toEqual(['Saturday', 'Sunday', 'Monday']);
    expect(fill(['JAN', 'MAR'], 2)).toEqual(['MAY', 'JUL']);
    expect(fill(['november'], 3)).toEqual(['december', 'january', 'february']);
    expect(fill(['January'], 1, SERIES, true)).toEqual(['December']);
  });

  test('dates go on by day, month or year as they show', () => {
    expect(fill([date(JAN_1_2027)], 2)).toEqual([String(JAN_1_2027 + 1), String(JAN_1_2027 + 2)]);
    expect(fill([date(JAN_1_2027), date(JAN_1_2027 + 7)], 1)).toEqual([String(JAN_1_2027 + 14)]);
    // 31 January, 28 February are not a month apart by day: by days, 28 apart.
    expect(fill([date(JAN_31_2027), date(FEB_28_2027)], 1)).toEqual([String(FEB_28_2027 + 28)]);
    // 1 January, 1 February: by month, 1 March next (28 days on).
    expect(fill([date(JAN_1_2027), date(JAN_1_2027 + 31)], 1)).toEqual([
      String(JAN_1_2027 + 31 + 28),
    ]);
    // 1 January 2027, 1 January 2028: a year apart; 2028 is a leap year.
    expect(fill([date(JAN_1_2027), date(JAN_1_2027 + 365)], 1)).toEqual([
      String(JAN_1_2027 + 365 + 366),
    ]);
  });

  test('anything else is copied, a formula moved by as far as it goes', () => {
    expect(fill(['a', 'b'], 3)).toEqual(['a', 'b', 'a']);
    expect(fill(['=A1'], 2)).toEqual(['=A1@1', '=A1@2']);
    expect(fill(['=A1', 'x'], 2, SERIES, true)).toEqual(['x', '=A1@-2']);
    expect(fill(['', 'a'], 2)).toEqual([undefined, 'a']);
  });

  test('kinds mixed in a line each go on by themselves', () => {
    expect(fill(['1', 'x', '2', 'y'], 4)).toEqual(['3', 'x', '4', 'y']);
  });

  test('copied, as Ctrl+D copies, nothing is counted', () => {
    expect(fill(['Item 1'], 2, { series: false })).toEqual(['Item 1', 'Item 1']);
    expect(fill(['5'], 1, { series: false, toggle: true })).toEqual(['5']);
  });
});
