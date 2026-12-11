// Excel's filter conditions (Number, Text and Date Filters, the Custom AutoFilter and Top 10
// dialogs) as the engine's: a filter column has one condition. Those the engine has exactly
// (greater than, between, contains…) are used as they are; the rest (two conditions joined by
// And or Or, wildcards, text equals without case, Top 10, above or below average, the date
// periods) become a custom formula for the first row below the header. COUNTIF's criteria are
// AutoFilter's: `?` and `*` wildcards, `~` to escape them, no case. Each formula is written so
// that the menu can read it back: the item it came from shows as chosen, and its dialog opens
// filled in.

import { type Condition, formatNumber, type NumberFormat, toA1 } from '@usual-office/core/sheets';

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 30);

/** A date as people type it (`1/2/2027`, `2027-01-02`, or a day number) as a day number. */
export function parseDate(text: string): number | undefined {
  const t = text.trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  let y: number;
  let m: number;
  let d: number;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (us) [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3])];
  else if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return undefined;
  const at = new Date(Date.UTC(y, m - 1, d));
  if (at.getUTCFullYear() !== y || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d) return;
  return (at.getTime() - EPOCH) / DAY;
}

/** Which of Excel's filter submenus a column gets: by the kind of most of its values. */
export type ColumnKind = 'number' | 'text' | 'date';

/** Whether a number format shows a date: then the column's numbers are dates. */
export function isDateFormat(format: NumberFormat | undefined): boolean {
  if (format === undefined) return false;
  if (format.kind === 'date' || format.kind === 'dateTime') return true;
  if (format.kind !== 'custom' || format.pattern === undefined) return false;
  // Letters inside quotes, after a backslash or in brackets (`[Red]`) are not the date's.
  return /[dy]/i.test(format.pattern.replaceAll(/"[^"]*"|\\.|\[[^\]]*\]/g, ''));
}

/** The kind most of the values are; text when as many are text as numbers or dates. */
export function kindOf(kinds: Iterable<ColumnKind>): ColumnKind {
  const count = { number: 0, text: 0, date: 0 };
  for (const kind of kinds) count[kind]++;
  if (count.date > count.number && count.date > count.text) return 'date';
  if (count.number > count.text && count.number >= count.date) return 'number';
  return 'text';
}

/** The Custom AutoFilter's operators, in its order. */
export const OPERATORS = [
  'eq',
  'ne',
  'gt',
  'ge',
  'lt',
  'le',
  'begins',
  'notBegins',
  'ends',
  'notEnds',
  'contains',
  'notContains',
] as const;
export type Operator = (typeof OPERATORS)[number];

const NAMES: Record<Operator, string> = {
  eq: 'equals',
  ne: 'does not equal',
  gt: 'is greater than',
  ge: 'is greater than or equal to',
  lt: 'is less than',
  le: 'is less than or equal to',
  begins: 'begins with',
  notBegins: 'does not begin with',
  ends: 'ends with',
  notEnds: 'does not end with',
  contains: 'contains',
  notContains: 'does not contain',
};

const DATE_NAMES: Partial<Record<Operator, string>> = {
  gt: 'is after',
  ge: 'is after or equal to',
  lt: 'is before',
  le: 'is before or equal to',
};

/** An operator's name in the dialog: dates are after and before, not greater and less. */
export function operatorName(op: Operator, kind: ColumnKind): string {
  return (kind === 'date' ? DATE_NAMES[op] : undefined) ?? NAMES[op];
}

export type Part = { op: Operator; value: string };
/** What the Custom AutoFilter dialog holds: one condition, or two joined by And or Or. */
export type CustomRule = { first: Part; second?: Part | undefined; and: boolean };

/** Where a filter column's formula reads: its first row below the header, and all its rows. */
export type Place = { cell: string; column: string };

export function placeOf(column: number, headerRow: number, lastRow: number): Place {
  const letter = toA1(0, column).replace(/\d+$/, '');
  return {
    cell: `${letter}${headerRow + 2}`,
    column: `$${letter}$${headerRow + 2}:$${letter}$${lastRow + 1}`,
  };
}

const wild = /[*?~]/;

function number(text: string): number | undefined {
  const t = text.trim().replaceAll(',', '');
  if (t === '') return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

/** A value as the condition compares it: a date as its day number, for a date column. */
function valueOf(text: string, kind: ColumnKind): string | undefined {
  if (kind !== 'date') return text;
  if (text.trim() === '') return '';
  const day = parseDate(text);
  return day === undefined ? undefined : String(day);
}

const PREFIX: Record<Operator, string> = {
  eq: '=',
  ne: '<>',
  gt: '>',
  ge: '>=',
  lt: '<',
  le: '<=',
  begins: '',
  notBegins: '<>',
  ends: '',
  notEnds: '<>',
  contains: '',
  notContains: '<>',
};

/** COUNTIF's criterion for a part. */
function criterion({ op, value }: Part): string {
  switch (op) {
    case 'begins':
    case 'notBegins':
      return `${PREFIX[op]}${value}*`;
    case 'ends':
    case 'notEnds':
      return `${PREFIX[op]}*${value}`;
    case 'contains':
    case 'notContains':
      return `${PREFIX[op]}*${value}*`;
    default:
      return `${PREFIX[op]}${value}`;
  }
}

/** A part read back from COUNTIF's criterion (the inverse of `criterion`). */
function partOf(text: string): Part {
  const prefix = /^(<>|>=|<=|=|>|<)?/.exec(text)?.[0] ?? '';
  const rest = text.slice(prefix.length);
  const starts = rest.startsWith('*') && rest.length > 1;
  const ends = rest.endsWith('*') && !rest.endsWith('~*') && rest.length > 1;
  if (prefix === '' || prefix === '<>') {
    const not = prefix === '<>';
    if (starts && ends && rest.length > 2)
      return { op: not ? 'notContains' : 'contains', value: rest.slice(1, -1) };
    if (ends) return { op: not ? 'notBegins' : 'begins', value: rest.slice(0, -1) };
    if (starts) return { op: not ? 'notEnds' : 'ends', value: rest.slice(1) };
    return { op: not ? 'ne' : 'eq', value: rest };
  }
  const op = ({ '=': 'eq', '>': 'gt', '>=': 'ge', '<': 'lt', '<=': 'le' } as const)[prefix];
  return { op: op ?? 'eq', value: rest };
}

const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;

/** One part as the engine's own condition, when it has one exactly like it. */
function exact(part: Part, kind: ColumnKind): Condition | undefined {
  const { op, value } = part;
  if (kind === 'date') {
    const date = parseDate(value);
    if (date === undefined) return undefined;
    if (op === 'eq') return { type: 'dateIs', date };
    if (op === 'lt') return { type: 'dateIsBefore', date };
    if (op === 'gt') return { type: 'dateIsAfter', date };
    return undefined;
  }
  if (!wild.test(value) && value !== '') {
    if (op === 'contains') return { type: 'textContains', value };
    if (op === 'notContains') return { type: 'textDoesNotContain', value };
    if (op === 'begins') return { type: 'textStartsWith', value };
    if (op === 'ends') return { type: 'textEndsWith', value };
  }
  const n = number(value);
  if (kind === 'number' && n !== undefined) {
    const types = {
      eq: 'equalTo',
      ne: 'notEqualTo',
      gt: 'greaterThan',
      ge: 'greaterThanOrEqualTo',
      lt: 'lessThan',
      le: 'lessThanOrEqualTo',
    } as const;
    const type = types[op as keyof typeof types] as (typeof types)[keyof typeof types] | undefined;
    if (type !== undefined) return { type, value: n };
  }
  return undefined;
}

/**
 * The condition of the Custom AutoFilter's rule; `undefined` when a value is not what its
 * column takes (a date that is not one), or the first condition has no operator's value.
 */
export function customCondition(
  rule: CustomRule,
  place: Place,
  kind: ColumnKind,
): Condition | undefined {
  const parts = [rule.first, rule.second].filter(
    (part): part is Part => part !== undefined && (part === rule.first || part.value !== ''),
  );
  const values = parts.map((part) => valueOf(part.value, kind));
  if (values.some((value) => value === undefined)) return undefined;
  if (parts.length === 1 && parts[0] !== undefined) {
    const one = exact(parts[0], kind);
    if (one !== undefined) return one;
  }
  if (parts.length === 2 && rule.and) {
    const [a, b] = parts;
    const low = kind === 'date' ? parseDate(a?.value ?? '') : number(a?.value ?? '');
    const high = kind === 'date' ? parseDate(b?.value ?? '') : number(b?.value ?? '');
    if (a?.op === 'ge' && b?.op === 'le' && low !== undefined && high !== undefined)
      return { type: 'between', low, high };
  }
  const counts = parts.map(
    (part, i) =>
      `COUNTIF(${place.cell},${quote(criterion({ op: part.op, value: values[i] ?? '' }))})`,
  );
  const formula =
    counts.length === 1 ? `=${counts[0]}` : `=${rule.and ? 'AND' : 'OR'}(${counts.join(',')})`;
  return { type: 'customFormula', formula };
}

function shown(value: number, kind: ColumnKind) {
  return kind === 'date' ? formatNumber(value, { kind: 'date' }).text : String(value);
}

const one = (op: Operator, value: string): CustomRule => ({ first: { op, value }, and: true });

/** The Custom AutoFilter's rule a condition is, if it is one: to open the dialog filled in. */
export function ruleOf(
  condition: Condition | undefined,
  place: Place,
  kind: ColumnKind,
): CustomRule | undefined {
  if (condition === undefined) return undefined;
  switch (condition.type) {
    case 'textContains':
      return one('contains', condition.value);
    case 'textDoesNotContain':
      return one('notContains', condition.value);
    case 'textStartsWith':
      return one('begins', condition.value);
    case 'textEndsWith':
      return one('ends', condition.value);
    case 'dateIs':
      return one('eq', shown(condition.date, 'date'));
    case 'dateIsBefore':
      return one('lt', shown(condition.date, 'date'));
    case 'dateIsAfter':
      return one('gt', shown(condition.date, 'date'));
    case 'equalTo':
      return one('eq', String(condition.value));
    case 'notEqualTo':
      return one('ne', String(condition.value));
    case 'greaterThan':
      return one('gt', String(condition.value));
    case 'greaterThanOrEqualTo':
      return one('ge', String(condition.value));
    case 'lessThan':
      return one('lt', String(condition.value));
    case 'lessThanOrEqualTo':
      return one('le', String(condition.value));
    case 'between':
      return {
        first: { op: 'ge', value: shown(condition.low, kind) },
        second: { op: 'le', value: shown(condition.high, kind) },
        and: true,
      };
    case 'customFormula':
      return parseCustom(condition.formula, place, kind);
    default:
      return undefined;
  }
}

function parseCustom(formula: string, place: Place, kind: ColumnKind): CustomRule | undefined {
  const count = `COUNTIF\\(${place.cell},"((?:[^"]|"")*)"\\)`;
  const single = new RegExp(`^=${count}$`).exec(formula);
  const pair = new RegExp(`^=(AND|OR)\\(${count},${count}\\)$`).exec(formula);
  const read = (text: string | undefined): Part => {
    const part = partOf((text ?? '').replaceAll('""', '"'));
    if (kind !== 'date') return part;
    const day = number(part.value);
    return day === undefined ? part : { ...part, value: shown(day, 'date') };
  };
  if (single) return { first: read(single[1]), and: true };
  if (pair) return { first: read(pair[2]), second: read(pair[3]), and: pair[1] === 'AND' };
  return undefined;
}

/** What the Top 10 AutoFilter dialog holds. */
export type TopRule = { top: boolean; count: number; percent: boolean };

function topFormula(top: boolean, percent: boolean, n: string, place: Place) {
  const { cell, column } = place;
  const k = percent ? `MAX(1,INT(COUNT(${column})*${n}/100))` : `MIN(${n},COUNT(${column}))`;
  return `=AND(ISNUMBER(${cell}),${cell}${top ? '>=' : '<='}${top ? 'LARGE' : 'SMALL'}(${column},${k}))`;
}

export function topCondition(rule: TopRule, place: Place): Condition {
  return {
    type: 'customFormula',
    formula: topFormula(rule.top, rule.percent, `${rule.count}`, place),
  };
}

export function topOf(condition: Condition | undefined, place: Place): TopRule | undefined {
  if (condition?.type !== 'customFormula') return undefined;
  for (const top of [true, false])
    for (const percent of [false, true]) {
      const [before, after] = topFormula(top, percent, '\u0000', place).split('\u0000');
      if (before === undefined || after === undefined) continue;
      const { formula } = condition;
      if (!formula.startsWith(before) || !formula.endsWith(after)) continue;
      const count = Number(formula.slice(before.length, formula.length - after.length));
      if (Number.isFinite(count)) return { top, count, percent };
    }
  return undefined;
}

export function averageCondition(above: boolean, place: Place): Condition {
  const { cell, column } = place;
  return {
    type: 'customFormula',
    formula: `=AND(ISNUMBER(${cell}),${cell}${above ? '>' : '<'}AVERAGE(${column}))`,
  };
}

/** Excel's Date Filters that need no value, in its order. */
export const PERIODS = [
  ['tomorrow', 'Tomorrow'],
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['nextWeek', 'Next Week'],
  ['thisWeek', 'This Week'],
  ['lastWeek', 'Last Week'],
  ['nextMonth', 'Next Month'],
  ['thisMonth', 'This Month'],
  ['lastMonth', 'Last Month'],
  ['nextQuarter', 'Next Quarter'],
  ['thisQuarter', 'This Quarter'],
  ['lastQuarter', 'Last Quarter'],
  ['nextYear', 'Next Year'],
  ['thisYear', 'This Year'],
  ['lastYear', 'Last Year'],
  ['yearToDate', 'Year to Date'],
] as const;
export type Period = (typeof PERIODS)[number][0];

/** All Dates in the Period: the quarters, then the months. */
export const IN_PERIOD = [
  ...[1, 2, 3, 4].map((q) => [`q${q}`, `Quarter ${q}`] as const),
  ...[
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ].map((name, i) => [`m${i + 1}`, name] as const),
];

const T = 'TODAY()';
const WEEK = `${T}-WEEKDAY(${T})+1`;
const QUARTER = `DATE(YEAR(${T}),INT((MONTH(${T})-1)/3)*3+1,1)`;

/** Each period's first and last days, as formulas. */
const SPANS: Record<Exclude<Period, 'today' | 'tomorrow' | 'yesterday'>, [string, string]> = {
  nextWeek: [`${WEEK}+7`, `${WEEK}+13`],
  thisWeek: [WEEK, `${WEEK}+6`],
  lastWeek: [`${WEEK}-7`, `${WEEK}-1`],
  nextMonth: [`EOMONTH(${T},0)+1`, `EOMONTH(${T},1)`],
  thisMonth: [`EOMONTH(${T},-1)+1`, `EOMONTH(${T},0)`],
  lastMonth: [`EOMONTH(${T},-2)+1`, `EOMONTH(${T},-1)`],
  nextQuarter: [`EDATE(${QUARTER},3)`, `EOMONTH(${QUARTER},5)`],
  thisQuarter: [QUARTER, `EOMONTH(${QUARTER},2)`],
  lastQuarter: [`EDATE(${QUARTER},-3)`, `EOMONTH(${QUARTER},-1)`],
  nextYear: [`DATE(YEAR(${T})+1,1,1)`, `DATE(YEAR(${T})+1,12,31)`],
  thisYear: [`DATE(YEAR(${T}),1,1)`, `DATE(YEAR(${T}),12,31)`],
  lastYear: [`DATE(YEAR(${T})-1,1,1)`, `DATE(YEAR(${T})-1,12,31)`],
  yearToDate: [`DATE(YEAR(${T}),1,1)`, T],
};

/** The condition of a date period (`Period`, or `q1`…`q4`, `m1`…`m12` of All Dates in the Period). */
export function periodCondition(period: string, place: Place): Condition | undefined {
  const { cell } = place;
  if (period === 'today' || period === 'tomorrow' || period === 'yesterday')
    return { type: 'dateIsRelative', date: period };
  const span = SPANS[period as keyof typeof SPANS] as [string, string] | undefined;
  let test: string | undefined;
  if (span !== undefined) test = `INT(${cell})>=${span[0]},INT(${cell})<=${span[1]}`;
  const q = /^q([1-4])$/.exec(period);
  if (q) test = `INT((MONTH(${cell})-1)/3)+1=${q[1]}`;
  const m = /^m(\d{1,2})$/.exec(period);
  if (m) test = `MONTH(${cell})=${m[1]}`;
  if (test === undefined) return undefined;
  return { type: 'customFormula', formula: `=AND(ISNUMBER(${cell}),${test})` };
}

const ALL_PERIODS = [...PERIODS.map(([p]) => p), ...IN_PERIOD.map(([p]) => p)];

/** The date period a condition is, if it is one. */
export function periodOf(condition: Condition | undefined, place: Place): string | undefined {
  if (condition === undefined) return undefined;
  if (
    condition.type === 'dateIsRelative' &&
    ['today', 'tomorrow', 'yesterday'].includes(condition.date)
  )
    return condition.date;
  if (condition.type !== 'customFormula') return undefined;
  return ALL_PERIODS.find((period) => {
    const made = periodCondition(period, place);
    return made?.type === 'customFormula' && made.formula === condition.formula;
  });
}

/**
 * Which of a filter submenu's items made a condition: to show it chosen. Equals… and the
 * others are the Custom AutoFilter's, by its operator and how many parts it has.
 */
export type Chosen =
  | { kind: 'custom'; rule: CustomRule }
  | { kind: 'top'; rule: TopRule }
  | { kind: 'above' }
  | { kind: 'below' }
  | { kind: 'period'; period: string };

export function chosenOf(
  condition: Condition | undefined,
  place: Place,
  kind: ColumnKind,
): Chosen | undefined {
  if (condition === undefined) return undefined;
  const period = periodOf(condition, place);
  if (period !== undefined) return { kind: 'period', period };
  const top = topOf(condition, place);
  if (top !== undefined) return { kind: 'top', rule: top };
  for (const above of [true, false]) {
    const made = averageCondition(above, place);
    if (made.type === 'customFormula' && condition.type === 'customFormula')
      if (made.formula === condition.formula) return { kind: above ? 'above' : 'below' };
  }
  const rule = ruleOf(condition, place, kind);
  return rule === undefined ? undefined : { kind: 'custom', rule };
}
