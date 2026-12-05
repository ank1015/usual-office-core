// How Show Changes says a change, as Excel for the web's pane does: its time ("Sat at 5:58 PM",
// today's as a time), an icon for its kind, and its words, with the sheet and the address bold
// and the address in a chip ("Edited Sheet1 B2", "Merged Sheet1 B2:K10"); a cell's new value and
// its old one. In the browser's language and time zone, unless told otherwise.

import type { CellChange, HistoryEntry, SummaryItem } from '@usual-office/core/history';

import type { ChangesFilter } from './request.ts';

type TimeOptions = { now?: number; locale?: string; timeZone?: string };

/** The day a time falls on, in the zone, as a number that goes up by one a day. */
function dayNumber(at: number, locale: string | undefined, timeZone: string | undefined) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

const yearOf = (at: number, locale: string | undefined, timeZone: string | undefined) =>
  new Intl.DateTimeFormat(locale, { timeZone, year: 'numeric' }).format(at);

/** A change's time: today's as a time, this week's as "Sat at 5:58 PM", then the date. */
export function changeTime(at: number, options: TimeOptions = {}): string {
  const { now = Date.now(), locale, timeZone } = options;
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
  const days = dayNumber(now, locale, timeZone) - dayNumber(at, locale, timeZone);
  if (days <= 0) return time;
  const day =
    days < 7
      ? new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short' }).format(at)
      : new Intl.DateTimeFormat(locale, {
          timeZone,
          month: 'short',
          day: 'numeric',
          ...(yearOf(at, locale, timeZone) === yearOf(now, locale, timeZone)
            ? {}
            : { year: 'numeric' }),
        }).format(at);
  return `${day} at ${time}`;
}

/** A server version's time, as Version History shows it: "November 29, 2:00 AM". */
export function versionTime(at: number, options: TimeOptions = {}): string {
  const { now = Date.now(), locale, timeZone } = options;
  const date = new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'long',
    day: 'numeric',
    ...(yearOf(at, locale, timeZone) === yearOf(now, locale, timeZone) ? {} : { year: 'numeric' }),
  }).format(at);
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).format(at);
  return `${date}, ${time}`;
}

/** A piece of a change's words: the sheet is `strong`; an address is `strong` in a `chip`. */
export type Segment = { text: string; strong?: true; chip?: true };

/** One line of a change's card: an icon (a ribbon icon's name) and the words. */
export type Line = { icon: string; segments: Segment[] };

/** An A1 address or range, standing alone: `B2`, `$A$1:D30`. */
const ADDRESS = /(?<![\w$])(\$?[A-Z]{1,3}\$?[1-9]\d*(?::\$?[A-Z]{1,3}\$?[1-9]\d*)?)(?![\w(])/g;

/** The icon for a change Excel shows as words, by what it did. */
function iconOf(text: string): string {
  const words = text.toLowerCase();
  const verb = words.split(/\s+/)[0] ?? '';
  const what = (rows: string, columns: string, sheet: string, cells: string) =>
    /\bsheets?\b/.test(words)
      ? sheet
      : /\brows?\b/.test(words)
        ? rows
        : /\bcolumns?\b/.test(words)
          ? columns
          : cells;
  if (verb === 'inserted' || verb === 'added')
    return what('insert-rows', 'insert-columns', 'insert-sheet', 'insert-cells');
  if (verb === 'deleted' || verb === 'removed')
    return what('delete-rows', 'delete-columns', 'delete-sheet', 'delete-cells');
  if (verb === 'merged') return 'merge-cells';
  if (verb === 'unmerged') return 'unmerge-cells';
  if (verb === 'formatted') return 'format-painter';
  if (verb === 'sorted') return 'sort-ascending';
  if (verb === 'filtered') return 'filter';
  if (verb === 'moved') return 'cut';
  if (verb === 'renamed') return 'layout:rename';
  if (verb === 'cleared') return 'clear';
  if (verb === 'restored') return 'layout:version-history';
  if (verb === 'froze' || verb === 'unfroze') return 'file:freeze-panes';
  if (/\b(comment|note)s?\b/.test(words)) return 'file:new-comment';
  return 'formulas:edit';
}

/** Words with the addresses in them made chips, and the sheet's name made bold. */
function wordsOf(text: string, sheetName: string | undefined): Segment[] {
  const segments: Segment[] = [];
  let sheetShown = sheetName === undefined || sheetName === '';
  const plain = (part: string) => {
    if (part === '') return;
    if (sheetName !== undefined && sheetName !== '' && part.includes(sheetName)) {
      const [before, ...after] = part.split(sheetName);
      if (before !== undefined && before !== '') segments.push({ text: before });
      segments.push({ text: sheetName, strong: true });
      sheetShown = true;
      plain(after.join(sheetName));
      return;
    }
    segments.push({ text: part });
  };
  let last = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const at = match.index;
    const address = match[1] ?? match[0];
    plain(text.slice(last, at));
    // A sheet named as an address would be (Q3): its name, not a place.
    if (!sheetShown && address === sheetName) {
      segments.push({ text: address, strong: true });
      sheetShown = true;
      last = at + match[0].length;
      continue;
    }
    // Excel names the sheet before the first address: "Merged Sheet1 B2:K10".
    if (!sheetShown && sheetName !== undefined) {
      segments.push({ text: sheetName, strong: true }, { text: ' ' });
      sheetShown = true;
    }
    segments.push({ text: address, strong: true, chip: true });
    last = at + match[0].length;
  }
  plain(text.slice(last));
  return segments;
}

/** One part of a change as a line of its card. */
export function lineOf(item: SummaryItem): Line {
  if (item.kind === 'cells') {
    return {
      icon: 'formulas:edit',
      segments: [
        { text: 'Edited ' },
        { text: item.sheetName, strong: true },
        { text: ' ' },
        { text: item.range, strong: true, chip: true },
      ],
    };
  }
  return { icon: iconOf(item.text), segments: wordsOf(item.text, item.sheetName) };
}

/** The line a restore is said as, when its parts do not say it already. */
const RESTORED: Line = {
  icon: 'layout:version-history',
  segments: [{ text: 'Restored a previous version' }],
};

/**
 * A change's lines. An undo says so first, then what it did (the server says an undo's other
 * parts generically: "Changed tables on List"); a restore says it restored a version.
 */
export function linesOf(entry: HistoryEntry): Line[] {
  const lines = joined(entry.items.map(lineOf));
  if (entry.restore === true) {
    const said = lines.some((line) => textOf(line.segments).startsWith('Restored'));
    return said ? lines : [RESTORED, ...lines];
  }
  if (entry.undo === true)
    return [{ icon: 'undo', segments: [{ text: 'Undid a change' }] }, ...lines];
  return lines;
}

/**
 * Lines that say the same of other places, one after the other, as one: "Changed the width of
 * Assumptions A:A", "… B:B", "… C:H" are "Changed the width of Assumptions A:A, B:B, C:H".
 */
export function joined(lines: Line[]): Line[] {
  const groups: { icon: string; head: Segment[]; tails: Segment[]; whole: Segment[] }[] = [];
  for (const line of lines) {
    const head = line.segments.slice(0, -1);
    const tail = line.segments.at(-1);
    const last = groups.at(-1);
    if (
      last !== undefined &&
      tail !== undefined &&
      head.length > 0 &&
      last.icon === line.icon &&
      sameSegments(last.head, head) &&
      last.tails.every((t) => t.chip === tail.chip && t.strong === tail.strong)
    ) {
      last.tails.push(tail);
      continue;
    }
    groups.push({
      icon: line.icon,
      head,
      tails: tail === undefined ? [] : [tail],
      whole: line.segments,
    });
  }
  return groups.map(({ icon, head, tails, whole }) => {
    if (tails.length < 2) return { icon, segments: whole };
    const segments: Segment[] = [...head];
    tails.forEach((segment, i) => {
      if (i > 0) segments.push({ text: ', ' });
      // A place said after the words keeps its space only before the first.
      segments.push(
        i > 0 && segment.chip === undefined
          ? { ...segment, text: segment.text.trimStart() }
          : segment,
      );
    });
    return { icon, segments };
  });
}

const sameSegments = (a: Segment[], b: Segment[]) =>
  a.length === b.length &&
  a.every((s, i) => s.text === b[i]?.text && s.strong === b[i]?.strong && s.chip === b[i]?.chip);

/** A line's words as plain text. */
export const textOf = (segments: Segment[]) => segments.map((s) => s.text).join('');

/** What a cell shows, before or after: its value as shown, else what was typed. */
export const shownValue = (value: CellChange['before']) =>
  value.display === '' ? value.input : value.display;

/** The cells a change lists, and how many more it changed: "and 3 more cells". */
export function cellsOf(item: Extract<SummaryItem, { kind: 'cells' }>): {
  cells: CellChange[];
  more: string | undefined;
} {
  const rest = item.count - item.cells.length;
  return {
    cells: item.cells,
    more: rest <= 0 ? undefined : `and ${rest} more ${rest === 1 ? 'cell' : 'cells'}`,
  };
}

/** A sheet's name in a reference, quoted when it must be: `'My data'!B2`. */
export function sheetReference(name: string): string {
  return /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`;
}

/** What the filter row says the pane shows: "This workbook", "Sheet1", "Sheet1!B2:D9". */
export function scopeLabel(scope: ChangesFilter, sheetName: (id: string) => string): string {
  if (scope.scope === 'workbook') return 'This workbook';
  const name = sheetName(scope.sheet);
  return scope.scope === 'sheet' ? name : `${sheetReference(name)}!${scope.range}`;
}
