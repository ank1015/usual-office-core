import { type Condition, Workbook } from '@usual-office/core/sheets';
import { afterEach, expect, test, vi } from 'vitest';

import {
  averageCondition,
  chosenOf,
  type ColumnKind,
  customCondition,
  type CustomRule,
  IN_PERIOD,
  isDateFormat,
  kindOf,
  PERIODS,
  periodCondition,
  placeOf,
  topCondition,
} from './filterRules.ts';

const sheet = 'sheet-1';
afterEach(() => vi.useRealTimers());

/** The rows of A2:A<n> a condition on column A shows, as their inputs. */
function shows(inputs: string[], condition: Condition | undefined) {
  using book = Workbook.create();
  ['Head', ...inputs].forEach((input, row) =>
    book.apply({ type: 'setCell', sheet, row, col: 0, input }),
  );
  book.apply({
    type: 'setFilter',
    sheet,
    range: { startRow: 0, startCol: 0, endRow: inputs.length, endCol: 0 },
  });
  if (condition === undefined) throw new Error('no condition');
  book.apply({ type: 'setFilterCriteria', sheet, column: 0, criteria: { condition } });
  const hidden = new Set(book.filteredRows(sheet));
  return inputs.filter((_, i) => !hidden.has(i + 1));
}

const FRUIT = ['banana', 'Apple', 'cherry', 'apple pie', 'grape', ''];
const NUMBERS = ['5', '40', '10', '25', '1', 'n/a'];
const place = placeOf(0, 0, 6);

function custom(rule: CustomRule, kind: ColumnKind = 'text') {
  const condition = customCondition(rule, place, kind);
  // Each reads back as the rule it was made from.
  expect(chosenOf(condition, place, kind)).toEqual({ kind: 'custom', rule });
  return condition;
}

const one = (op: CustomRule['first']['op'], value: string) =>
  shows(FRUIT, custom({ first: { op, value }, and: true }));

test('the Custom AutoFilter’s text operators, with wildcards and without case', () => {
  expect(one('eq', 'apple')).toEqual(['Apple']);
  expect(one('ne', 'apple')).toEqual(['banana', 'cherry', 'apple pie', 'grape', '']);
  expect(one('begins', 'ap')).toEqual(['Apple', 'apple pie']);
  expect(one('notBegins', 'ap')).toEqual(['banana', 'cherry', 'grape', '']);
  expect(one('ends', 'e')).toEqual(['Apple', 'apple pie', 'grape']);
  expect(one('notEnds', 'e')).toEqual(['banana', 'cherry', '']);
  expect(one('contains', 'an')).toEqual(['banana']);
  expect(one('notContains', 'an')).toEqual(['Apple', 'cherry', 'apple pie', 'grape', '']);
  expect(one('eq', 'gr?pe')).toEqual(['grape']);
  expect(one('eq', 'c*')).toEqual(['cherry']);
  // Exact ones are the engine's own conditions.
  expect(
    customCondition({ first: { op: 'contains', value: 'an' }, and: true }, place, 'text'),
  ).toEqual({ type: 'textContains', value: 'an' });
});

test('two conditions, joined by And or Or', () => {
  expect(
    shows(
      FRUIT,
      custom({
        first: { op: 'begins', value: 'b' },
        second: { op: 'begins', value: 'c' },
        and: false,
      }),
    ),
  ).toEqual(['banana', 'cherry']);
  expect(
    shows(
      FRUIT,
      custom({
        first: { op: 'begins', value: 'a' },
        second: { op: 'ends', value: 'e' },
        and: true,
      }),
    ),
  ).toEqual(['Apple', 'apple pie']);
  // A quote in a value is kept.
  expect(
    shows(['say "hi"', 'no'], custom({ first: { op: 'contains', value: '"h*' }, and: true })),
  ).toEqual(['say "hi"']);
});

test('number operators are the engine’s, and Between is greater-or-equal and less-or-equal', () => {
  expect(
    shows(
      NUMBERS,
      customCondition({ first: { op: 'gt', value: '10' }, and: true }, place, 'number'),
    ),
  ).toEqual(['40', '25']);
  const between = custom(
    { first: { op: 'ge', value: '5' }, second: { op: 'le', value: '25' }, and: true },
    'number',
  );
  expect(between).toEqual({ type: 'between', low: 5, high: 25 });
  expect(shows(NUMBERS, between)).toEqual(['5', '10', '25']);
  expect(
    shows(
      NUMBERS,
      custom(
        { first: { op: 'lt', value: '5' }, second: { op: 'gt', value: '30' }, and: false },
        'number',
      ),
    ),
  ).toEqual(['40', '1']);
});

test('date operators compare days', () => {
  const dates = ['1/2/2027', '1/5/2027', '2/1/2027', 'later'];
  const after = custom({ first: { op: 'ge', value: '1/5/2027' }, and: true }, 'date');
  expect(shows(dates, after)).toEqual(['1/5/2027', '2/1/2027']);
  expect(
    shows(dates, custom({ first: { op: 'lt', value: '1/5/2027' }, and: true }, 'date')),
  ).toEqual(['1/2/2027']);
  expect(
    customCondition({ first: { op: 'eq', value: 'soon' }, and: true }, place, 'date'),
  ).toBeUndefined();
});

test('Top 10 and Bottom, by items or percent, and above or below the average', () => {
  const top = (rule: { top: boolean; count: number; percent: boolean }) => {
    const condition = topCondition(rule, place);
    expect(chosenOf(condition, place, 'number')).toEqual({ kind: 'top', rule });
    return shows(NUMBERS, condition);
  };
  expect(top({ top: true, count: 2, percent: false })).toEqual(['40', '25']);
  expect(top({ top: false, count: 2, percent: false })).toEqual(['5', '1']);
  // More than there are: all of them.
  expect(top({ top: true, count: 10, percent: false })).toEqual(['5', '40', '10', '25', '1']);
  expect(top({ top: true, count: 40, percent: true })).toEqual(['40', '25']);
  expect(shows(NUMBERS, averageCondition(true, place))).toEqual(['40', '25']);
  expect(shows(NUMBERS, averageCondition(false, place))).toEqual(['5', '10', '1']);
  expect(chosenOf(averageCondition(false, place), place, 'number')).toEqual({ kind: 'below' });
});

test('the date periods, counted from today', () => {
  vi.useFakeTimers();
  // A Wednesday.
  vi.setSystemTime(new Date('2026-11-18T10:00:00'));
  const dates = [
    '11/18/2026',
    '11/19/2026',
    '11/15/2026',
    '11/24/2026',
    '11/10/2026',
    '12/3/2026',
    '10/31/2026',
    '1/15/2027',
    '8/1/2026',
    '3/3/2025',
    '1/1/2026',
    'text',
  ];
  const on = (period: string) => {
    const condition = periodCondition(period, place);
    expect(chosenOf(condition, place, 'date')).toEqual({ kind: 'period', period });
    return shows(dates, condition);
  };
  expect(on('today')).toEqual(['11/18/2026']);
  expect(on('tomorrow')).toEqual(['11/19/2026']);
  expect(on('thisWeek')).toEqual(['11/18/2026', '11/19/2026', '11/15/2026']);
  expect(on('nextWeek')).toEqual(['11/24/2026']);
  expect(on('lastWeek')).toEqual(['11/10/2026']);
  expect(on('nextMonth')).toEqual(['12/3/2026']);
  expect(on('lastMonth')).toEqual(['10/31/2026']);
  expect(on('thisQuarter')).toEqual([
    '11/18/2026',
    '11/19/2026',
    '11/15/2026',
    '11/24/2026',
    '11/10/2026',
    '12/3/2026',
    '10/31/2026',
  ]);
  expect(on('nextQuarter')).toEqual(['1/15/2027']);
  expect(on('lastQuarter')).toEqual(['8/1/2026']);
  expect(on('nextYear')).toEqual(['1/15/2027']);
  expect(on('lastYear')).toEqual(['3/3/2025']);
  expect(on('yearToDate')).toEqual([
    '11/18/2026',
    '11/15/2026',
    '11/10/2026',
    '10/31/2026',
    '8/1/2026',
    '1/1/2026',
  ]);
  expect(on('q1')).toEqual(['1/15/2027', '3/3/2025', '1/1/2026']);
  expect(on('m11')).toEqual(['11/18/2026', '11/19/2026', '11/15/2026', '11/24/2026', '11/10/2026']);
  // Every period makes a condition.
  for (const [period] of [...PERIODS, ...IN_PERIOD])
    expect(periodCondition(period, place)).toBeDefined();
});

test('a column’s kind is that of most of its values; date formats are told apart', () => {
  expect(kindOf(['number', 'number', 'text'])).toBe('number');
  expect(kindOf(['number', 'text'])).toBe('text');
  expect(kindOf(['date', 'date', 'number'])).toBe('date');
  expect(kindOf([])).toBe('text');
  expect(isDateFormat({ kind: 'date' })).toBe(true);
  expect(isDateFormat({ kind: 'custom', pattern: 'dd/mm/yyyy' })).toBe(true);
  expect(isDateFormat({ kind: 'custom', pattern: '[Red]0.00' })).toBe(false);
  expect(isDateFormat({ kind: 'number' })).toBe(false);
});
