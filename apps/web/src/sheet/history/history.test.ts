// Show Changes' words, times, people and filters, on made-up changes.

import type { HistoryEntry, SummaryItem } from '@usual-office/core/history';
import { describe, expect, test } from 'vitest';

import { historyPath } from './api.ts';
import { dateFrom, filtersFor, narrowed, pastDate, queryOf, sameQuery, shows } from './filters.ts';
import {
  cellsOf,
  changeTime,
  joined,
  lineOf,
  linesOf,
  scopeLabel,
  shownValue,
  textOf,
  versionTime,
} from './format.ts';
import { colorOf, initialsOfAuthor, isAgent, shortNameOf, uniqueAuthors } from './people.ts';

const options = { locale: 'en-US', timeZone: 'UTC' };
// Tuesday, December 1, 2026, 15:00 UTC.
const NOW = Date.UTC(2026, 11, 1, 15, 0);
const at = (days: number, hours: number, minutes = 0) =>
  Date.UTC(2026, 11, 1 - days, hours, minutes);

const sam = { id: 'acct-sam', name: 'sam.lee@example.com' };
const robin = { id: 'guest:1', name: 'Robin' };
const claude = { id: 'agent:c1', name: 'Claude (for sam.lee@example.com)' };

function entry(seq: number, when: number, author = sam, items: SummaryItem[] = []): HistoryEntry {
  return { seq, id: `e${seq}`, at: when, author, items };
}

const cells = (count: number, n = count): Extract<SummaryItem, { kind: 'cells' }> => ({
  kind: 'cells',
  sheet: 's1',
  sheetName: 'Sheet1',
  range: count === 1 ? 'B2' : 'B2:D9',
  count,
  cells: Array.from({ length: n }, (_, i) => ({
    address: `B${i + 2}`,
    before: { input: '', display: '' },
    after: { input: `=${i}+1`, display: String(i + 1) },
  })),
});

/** A line of a change to columns' widths on Assumptions. */
const width = (range: string) =>
  lineOf({
    kind: 'other',
    sheet: 's1',
    sheetName: 'Assumptions',
    text: `Changed the width of Assumptions ${range}`,
  });

/** A line of a change formatting cells on Sheet1. */
const formatted = (range: string) =>
  lineOf({ kind: 'other', sheet: 's1', sheetName: 'Sheet1', text: `Formatted ${range}` });

describe('times', () => {
  test("today's change shows its time; this week's its day and time; older its date", () => {
    expect(changeTime(at(0, 9, 5), { ...options, now: NOW })).toBe('9:05 AM');
    expect(changeTime(at(3, 17, 58), { ...options, now: NOW })).toBe('Sat at 5:58 PM');
    expect(changeTime(at(1, 8), { ...options, now: NOW })).toBe('Mon at 8:00 AM');
    expect(changeTime(at(10, 8), { ...options, now: NOW })).toBe('Nov 21 at 8:00 AM');
    expect(changeTime(Date.UTC(2025, 5, 3, 8), { ...options, now: NOW })).toBe(
      'Jun 3, 2025 at 8:00 AM',
    );
  });

  test('a version shows its date and time, the year when not this one', () => {
    expect(versionTime(Date.UTC(2026, 10, 29, 2), { ...options, now: NOW })).toBe(
      'November 29, 2:00 AM',
    );
    expect(versionTime(Date.UTC(2025, 10, 29, 2), { ...options, now: NOW })).toBe(
      'November 29, 2025, 2:00 AM',
    );
  });
});

const name = (id: string) => ({ s1: 'Sheet1', s2: 'My data' })[id] ?? id;

describe('words', () => {
  test('an edited cell is "Edited", its sheet bold, its address in a chip', () => {
    const line = lineOf(cells(1));
    expect(line.icon).toBe('formulas:edit');
    expect(line.segments).toEqual([
      { text: 'Edited ' },
      { text: 'Sheet1', strong: true },
      { text: ' ' },
      { text: 'B2', strong: true, chip: true },
    ]);
  });

  test("other changes keep the server's words, the sheet named before the first address", () => {
    const merged = lineOf({
      kind: 'other',
      sheet: 's1',
      sheetName: 'Sheet1',
      text: 'Merged B2:K10',
    });
    expect(merged.icon).toBe('merge-cells');
    expect(merged.segments).toEqual([
      { text: 'Merged ' },
      { text: 'Sheet1', strong: true },
      { text: ' ' },
      { text: 'B2:K10', strong: true, chip: true },
    ]);
    const moved = lineOf({ kind: 'other', sheetName: 'Sheet1', text: 'Moved D23 → C12' });
    expect(moved.icon).toBe('cut');
    expect(textOf(moved.segments)).toBe('Moved Sheet1 D23 → C12');
    expect(moved.segments.filter((s) => s.chip).map((s) => s.text)).toEqual(['D23', 'C12']);
  });

  test('lines that say the same of other places, one after another, are one', () => {
    const height = lineOf({
      kind: 'other',
      sheet: 's1',
      sheetName: 'Assumptions',
      text: 'Changed the height of Assumptions 1:1',
    });
    const lines = joined([width('A:A'), width('B:B'), width('C:H'), height]);
    expect(lines.map((line) => textOf(line.segments))).toEqual([
      'Changed the width of Assumptions A:A, B:B, C:H',
      'Changed the height of Assumptions 1:1',
    ]);
    // Addresses in chips stay chips, each its own.
    const [one] = joined([formatted('A1:H21'), formatted('J1')]);
    expect(textOf(one?.segments ?? [])).toBe('Formatted Sheet1 A1:H21, J1');
    expect(one?.segments.filter((s) => s.chip).map((s) => s.text)).toEqual(['A1:H21', 'J1']);
    // Another sheet's is not joined.
    const other = lineOf({
      kind: 'other',
      sheet: 's2',
      sheetName: 'Cash Flow',
      text: 'Changed the width of Cash Flow A:A',
    });
    expect(joined([width('A:A'), other])).toHaveLength(2);
  });

  test('words with no address, or the sheet named in them, are left as they are', () => {
    const rows = lineOf({ kind: 'other', sheetName: 'Sheet1', text: 'Inserted 3 rows at row 5' });
    expect(rows.icon).toBe('insert-rows');
    expect(rows.segments).toEqual([{ text: 'Inserted 3 rows at row 5' }]);
    const renamed = lineOf({ kind: 'other', sheetName: 'Data', text: 'Renamed the sheet to Data' });
    expect(renamed.icon).toBe('layout:rename');
    expect(renamed.segments).toEqual([
      { text: 'Renamed the sheet to ' },
      { text: 'Data', strong: true },
    ]);
    expect(lineOf({ kind: 'other', text: 'Deleted the sheet Q3' }).icon).toBe('delete-sheet');
    expect(lineOf({ kind: 'other', text: 'Inserted 2 columns at C' }).icon).toBe('insert-columns');
    expect(lineOf({ kind: 'other', text: 'Formatted A1:D1' }).icon).toBe('format-painter');
  });

  test("the server's words, which name the sheet: bold, the addresses in chips", () => {
    const merged = lineOf({
      kind: 'other',
      sheet: 's1',
      sheetName: 'Sheet1',
      text: 'Merged Sheet1 B2:K10',
    });
    expect(merged.segments).toEqual([
      { text: 'Merged ' },
      { text: 'Sheet1', strong: true },
      { text: ' ' },
      { text: 'B2:K10', strong: true, chip: true },
    ]);
    // A sheet whose name is an address's.
    const q3 = lineOf({ kind: 'other', sheet: 's3', sheetName: 'Q3', text: 'Unmerged Q3 A1:B2' });
    expect(q3.icon).toBe('unmerge-cells');
    expect(q3.segments).toEqual([
      { text: 'Unmerged ' },
      { text: 'Q3', strong: true },
      { text: ' ' },
      { text: 'A1:B2', strong: true, chip: true },
    ]);
    const generic = lineOf({
      kind: 'other',
      sheet: 's2',
      sheetName: 'List',
      text: 'Changed tables on List',
    });
    expect(generic.segments).toEqual([
      { text: 'Changed tables on ' },
      { text: 'List', strong: true },
    ]);
    expect(lineOf({ kind: 'other', text: 'Froze panes on Sheet1' }).icon).toBe('file:freeze-panes');
  });

  test('an undo says so before what it did; a restore says it restored a version once', () => {
    const undo = {
      ...entry(4, NOW, sam, [
        cells(1),
        { kind: 'other', sheet: 's2', sheetName: 'List', text: 'Changed tables on List' },
      ]),
      undo: true,
    } satisfies HistoryEntry;
    expect(linesOf(undo).map((l) => textOf(l.segments))).toEqual([
      'Undid a change',
      'Edited Sheet1 B2',
      'Changed tables on List',
    ]);
    // As the server says it.
    const restore = {
      ...entry(5, NOW, sam, [{ kind: 'other', text: 'Restored a previous version' }]),
      restore: true,
    } satisfies HistoryEntry;
    expect(linesOf(restore).map((l) => [l.icon, textOf(l.segments)])).toEqual([
      ['layout:version-history', 'Restored a previous version'],
    ]);
    // With nothing said of it.
    expect(linesOf({ ...entry(6, NOW, sam, []), restore: true }).map((l) => l.icon)).toEqual([
      'layout:version-history',
    ]);
  });

  test('a change lists the cells it carries, then how many more it changed', () => {
    expect(cellsOf(cells(1)).more).toBeUndefined();
    expect(cellsOf(cells(21, 20))).toMatchObject({ more: 'and 1 more cell' });
    const many = cellsOf(cells(120, 20));
    expect(many.cells).toHaveLength(20);
    expect(many.more).toBe('and 100 more cells');
    // The value shown, or what was typed when nothing shows.
    expect(shownValue({ input: '=1+1', display: '2' })).toBe('2');
    expect(shownValue({ input: "'", display: '' })).toBe("'");
  });

  test('the filter row says what the pane shows', () => {
    expect(scopeLabel({ scope: 'workbook' }, name)).toBe('This workbook');
    expect(scopeLabel({ scope: 'sheet', sheet: 's1' }, name)).toBe('Sheet1');
    expect(scopeLabel({ scope: 'range', sheet: 's1', range: 'B2:D9' }, name)).toBe('Sheet1!B2:D9');
    expect(scopeLabel({ scope: 'range', sheet: 's2', range: 'A1' }, name)).toBe("'My data'!A1");
  });
});

describe('people', () => {
  test('a card names an agent alone, its credit saying for whom', () => {
    expect(shortNameOf(claude)).toBe('Claude');
    expect(shortNameOf({ id: 'link:l1', name: 'ChatGPT (for sam.lee@example.com)' })).toBe(
      'ChatGPT',
    );
    // People are named in full.
    expect(shortNameOf(sam)).toBe('sam.lee@example.com');
    expect(shortNameOf({ id: 'guest:2', name: 'Claude (for nobody)' })).toBe('Claude (for nobody)');
  });

  test("initials come from an address, a name's words, or an agent's name", () => {
    expect(initialsOfAuthor(sam)).toBe('SL');
    expect(initialsOfAuthor(robin)).toBe('R');
    expect(initialsOfAuthor({ id: 'g', name: 'Ananya Khandelwal' })).toBe('AK');
    expect(initialsOfAuthor(claude)).toBe('C');
  });

  test('a person has one colour wherever they are shown, whatever their name', () => {
    expect(colorOf(sam)).toBe(colorOf({ ...sam, name: 'Sam' }));
    expect(colorOf(sam)).toMatch(/^#[0-9a-f]{6}$/);
  });

  test('agents are those acting by a connection or an agent link', () => {
    expect(isAgent(claude)).toBe(true);
    expect(isAgent({ id: 'link:l1', name: 'Bot (for sam@example.com)' })).toBe(true);
    expect(isAgent(robin)).toBe(false);
    expect(isAgent(sam)).toBe(false);
    expect(uniqueAuthors([sam, robin, { ...sam }, claude]).map((a) => a.id)).toEqual([
      sam.id,
      robin.id,
      claude.id,
    ]);
  });
});

describe('filters', () => {
  test('a range or sheet is asked of the server', () => {
    expect(queryOf({ scope: 'workbook' })).toEqual({});
    expect(queryOf({ scope: 'sheet', sheet: 's1' })).toEqual({ sheet: 's1' });
    expect(queryOf({ scope: 'range', sheet: 's1', range: 'B2' })).toEqual({
      sheet: 's1',
      range: 'B2',
    });
    expect(sameQuery({ scope: 'sheet', sheet: 's1' }, { scope: 'sheet', sheet: 's1' })).toBe(true);
    expect(sameQuery({ scope: 'workbook' }, { scope: 'sheet', sheet: 's1' })).toBe(false);
    expect(historyPath('f 1', { before: 40, limit: 50, sheet: 's1', range: 'B2:D9' })).toBe(
      '/api/files/f%201/history?before=40&limit=50&sheet=s1&range=B2%3AD9',
    );
    expect(historyPath('f1')).toBe('/api/files/f1/history');
  });

  test('editors, the date and agents choose among the changes fetched', () => {
    const all = filtersFor({ scope: 'workbook' });
    const today = entry(3, at(0, 9), sam);
    const lastWeek = entry(2, at(5, 9), robin);
    const lastMonth = entry(1, at(20, 9), claude);
    const shown = (filters: typeof all) =>
      [today, lastWeek, lastMonth].filter((e) => shows(e, filters, NOW)).map((e) => e.seq);
    expect(shown(all)).toEqual([3, 2, 1]);
    expect(narrowed(all)).toBe(false);
    expect(shown({ ...all, editors: [robin.id, claude.id] })).toEqual([2, 1]);
    expect(shown({ ...all, agents: true })).toEqual([1]);
    expect(shown({ ...all, date: 'today' })).toEqual([3]);
    expect(shown({ ...all, date: 'week' })).toEqual([3, 2]);
    expect(shown({ ...all, date: 'month' })).toEqual([3, 2, 1]);
    expect(narrowed({ ...all, date: 'week' })).toBe(true);
    expect(dateFrom('any', NOW)).toBeUndefined();
  });

  test('changes older than the date shown mean no older page is needed', () => {
    const filters = { ...filtersFor({ scope: 'workbook' } as const), date: 'today' as const };
    expect(pastDate([entry(3, at(0, 9))], filters, NOW)).toBe(false);
    expect(pastDate([entry(3, at(0, 9)), entry(2, at(2, 9))], filters, NOW)).toBe(true);
    expect(pastDate([entry(2, at(2, 9))], filtersFor({ scope: 'workbook' }), NOW)).toBe(false);
  });
});
