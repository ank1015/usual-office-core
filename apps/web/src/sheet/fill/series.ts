// What the fill handle puts in the cells it is dragged over, as Google Sheets does: the cells
// dragged from are a line (a column's cells when filling down or up, a row's when filling across),
// and each cell filled continues that line. Its cells fall into kinds, and each kind continues on
// its own, in the line's cycle: numbers by their linear trend, dates by day, month or year, text
// ending in a number by that number, weekday and month names by name; anything else (text,
// booleans, formulas, empty cells) is copied, a formula moved by as far as it is copied.

import type { CellFormat, Value } from '@usual-office/core/sheets';

/** A cell of the line filled from; `undefined` for an empty one. */
export type LineCell = { input: string; value: Value; format?: CellFormat | undefined } | undefined;

/** How the cells continue: as a series (the fill handle), or copied (Ctrl+D, Ctrl+R). */
export type FillMode = {
  series: boolean;
  toggle?: boolean | undefined;
  countSingle?: boolean | undefined;
  format?: 'only' | 'keep';
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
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
];
const NAME_LISTS = {
  weekdayLong: WEEKDAYS,
  weekdayShort: WEEKDAYS.map((d) => d.slice(0, 3)),
  monthLong: MONTHS,
  monthShort: MONTHS.map((m) => m.slice(0, 3)),
} as const;
type NameList = keyof typeof NAME_LISTS;

type Case = 'upper' | 'lower' | 'title';

/** What a cell is to the series: the kind it continues with, and its part in it. */
type Member =
  | { kind: 'number'; key: 'number'; n: number }
  | { kind: 'date'; key: 'date'; n: number }
  | { kind: 'text'; key: string; prefix: string; suffix: string; n: number; digits: number }
  | { kind: 'name'; key: NameList; index: number; case: Case }
  | { kind: 'copy'; key: 'copy' };

const DATE_KINDS = new Set(['date', 'dateTime']);

/** Whether a number format shows a date: a date kind, or a pattern with days or years in it. */
function showsDate(format: CellFormat | undefined) {
  const number = format?.numberFormat;
  if (number === undefined) return false;
  if (DATE_KINDS.has(number.kind)) return true;
  if (number.kind !== 'custom' || number.pattern === undefined) return false;
  // Quoted text and escaped letters are not tokens.
  const tokens = number.pattern.replaceAll(/"[^"]*"|\\./g, '');
  return /[dy]/i.test(tokens);
}

function caseOf(text: string): Case {
  if (text === text.toUpperCase() && text !== text.toLowerCase()) return 'upper';
  if (text === text.toLowerCase()) return 'lower';
  return 'title';
}

function inCase(text: string, c: Case) {
  if (c === 'upper') return text.toUpperCase();
  if (c === 'lower') return text.toLowerCase();
  return text;
}

function memberOf(cell: LineCell): Member {
  if (cell === undefined || cell.input.startsWith('=')) return { kind: 'copy', key: 'copy' };
  const { value } = cell;
  if (value.type === 'number') {
    return showsDate(cell.format)
      ? { kind: 'date', key: 'date', n: value.value }
      : { kind: 'number', key: 'number', n: value.value };
  }
  if (value.type !== 'text') return { kind: 'copy', key: 'copy' };
  const text = value.value;
  const word = text.trim().toLowerCase();
  for (const [key, names] of Object.entries(NAME_LISTS) as [NameList, readonly string[]][]) {
    const index = names.findIndex((name) => name.toLowerCase() === word);
    if (index !== -1) return { kind: 'name', key, index, case: caseOf(text.trim()) };
  }
  // The last number in the text, and what is around it.
  const match = /^(.*?)(\d+)(\D*)$/s.exec(text);
  if (match !== null) {
    const [, prefix = '', digits = '', suffix = ''] = match;
    return {
      kind: 'text',
      key: `text:${prefix}\u0000${suffix}`,
      prefix,
      suffix,
      n: Number(digits),
      digits: digits.length,
    };
  }
  return { kind: 'copy', key: 'copy' };
}

/** The least-squares line through (0, ys[0]), (1, ys[1]), …: its value at 0 and its step. */
function trend(ys: number[]) {
  const m = ys.length;
  const meanX = (m - 1) / 2;
  const meanY = ys.reduce((a, b) => a + b, 0) / m;
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => {
    num += (x - meanX) * (y - meanY);
    den += (x - meanX) ** 2;
  });
  const step = den === 0 ? 0 : num / den;
  return { start: meanY - step * meanX, step };
}

/** A number written so that the engine reads it back, without floating-point noise. */
export function plain(n: number) {
  return String(Number(n.toPrecision(15)));
}

// Dates are days from 30 December 1899, as the engine keeps them (`numfmt/date.rs`).
function daysFromCivil(year: number, month: number, day: number) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = month > 2 ? month - 3 : month + 9;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}
const EPOCH = daysFromCivil(1899, 12, 30);

function civil(serial: number) {
  const z = serial + EPOCH + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

const daysInMonth = (year: number, month: number) =>
  daysFromCivil(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) -
  daysFromCivil(year, month, 1);

/** A date moved by whole months, its day kept (or the month's last, when it has fewer days). */
export function addMonths(serial: number, months: number) {
  const day = Math.floor(serial);
  const time = serial - day;
  const { year, month, day: d } = civil(day);
  const total = year * 12 + (month - 1) + months;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  return daysFromCivil(y, m, Math.min(d, daysInMonth(y, m))) - EPOCH + time;
}

/** The months between dates, when each is a whole number of months after the one before. */
function monthStep(serials: number[]) {
  const dates = serials.map((s) => (Number.isInteger(s) ? civil(s) : undefined));
  const first = dates[0];
  if (first === undefined || dates.some((d) => d?.day !== first.day)) return;
  const months = dates.map((d) => (d === undefined ? 0 : d.year * 12 + d.month));
  const step = (months[1] ?? 0) - (months[0] ?? 0);
  if (step === 0 || months.some((m, i) => i > 0 && m - (months[i - 1] ?? 0) !== step)) return;
  return step;
}

/**
 * The value of a kind's member `q` (its place among the kind's cells, counted on through the
 * cycles; negative before the first), as an input. `members` are the kind's cells in the line.
 */
function continued(members: Member[], q: number, mode: FillMode): string | undefined {
  const m = members.length;
  const at = members[((q % m) + m) % m];
  if (at === undefined || at.kind === 'copy') return;
  // One cell of a number is copied, unless toggled; several continue, unless toggled.
  const counted =
    mode.series &&
    (at.kind === 'number' ? (m > 1 || mode.countSingle === true) !== !!mode.toggle : !mode.toggle);
  if (!counted) return;
  switch (at.kind) {
    case 'number': {
      if (m === 1) return plain(at.n + q);
      const { start, step } = trend(members.map((x) => (x.kind === 'number' ? x.n : 0)));
      return plain(start + step * q);
    }
    case 'date': {
      const serials = members.map((x) => (x.kind === 'date' ? x.n : 0));
      const first = serials[0] ?? 0;
      if (m === 1) return plain(first + q);
      const months = monthStep(serials);
      if (months !== undefined) return plain(addMonths(first, months * q));
      const { start, step } = trend(serials);
      return plain(start + step * q);
    }
    case 'text': {
      const line = trend(members.map((x) => (x.kind === 'text' ? x.n : 0)));
      const n = m === 1 ? at.n + q : Math.round(line.start + line.step * q);
      // The number is digits in the text: below zero it counts up again (Item 0, Item 1, …)
      // rather than putting a minus sign in.
      return `${at.prefix}${String(Math.abs(n)).padStart(at.digits, '0')}${at.suffix}`;
    }
    case 'name': {
      const names = NAME_LISTS[at.key];
      const size = names.length;
      const indexes = members.map((x) => (x.kind === 'name' ? x.index : 0));
      const first = indexes[0] ?? 0;
      const step = m === 1 ? 1 : ((((indexes[1] ?? 0) - first) % size) + size) % size;
      // Names that do not go on by one step are copied.
      if (indexes.some((x, i) => i > 0 && (x - (indexes[i - 1] ?? 0) - step) % size !== 0)) return;
      const index = (((first + step * q) % size) + size) % size;
      return inCase(names[index] ?? '', at.case);
    }
  }
}

/**
 * The inputs of filled cells, from a line of `source` cells. `places` are where each cell filled
 * is, counted from the line's first cell (so `source.length` is right after it, and -1 right
 * before it). `translate` moves a formula by an offset along the line. An empty cell is
 * `undefined`.
 */
export function fillLine(
  source: LineCell[],
  places: number[],
  mode: FillMode,
  translate: (input: string, offset: number) => string,
): (string | undefined)[] {
  const n = source.length;
  const members = source.map(memberOf);
  // Each kind's cells, and each cell's place among them.
  const kinds = new Map<string, Member[]>();
  const rank = members.map((member) => {
    const list = kinds.get(member.key) ?? [];
    kinds.set(member.key, list);
    list.push(member);
    return list.length - 1;
  });
  return places.map((place) => {
    const i = ((place % n) + n) % n;
    const cycle = Math.floor(place / n);
    const member = members[i];
    const cell = source[i];
    if (member === undefined || cell === undefined) return;
    const list = kinds.get(member.key) ?? [member];
    const value = continued(list, cycle * list.length + (rank[i] ?? 0), mode);
    if (value !== undefined) return value;
    return cell.input.startsWith('=') ? translate(cell.input, place - i) : cell.input;
  });
}
