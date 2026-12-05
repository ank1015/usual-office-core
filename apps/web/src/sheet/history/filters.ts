// Show Changes' filters (Excel's "Filter changes" menu). The range or sheet is asked of the
// server (`sheet`, `range` of GET /api/files/:id/history), which alone knows where each change
// was; the editors, the date and "Edited by agents" choose among the changes fetched.

import type { HistoryEntry } from '@usual-office/core/history';

import { isAgent } from './people.ts';
import type { ChangesFilter } from './request.ts';

export type DateFilter = 'any' | 'today' | 'week' | 'month';

export const DATE_FILTERS: { date: DateFilter; label: string }[] = [
  { date: 'any', label: 'Any time' },
  { date: 'today', label: 'Today' },
  { date: 'week', label: 'Last 7 days' },
  { date: 'month', label: 'Last 30 days' },
];

export type Filters = {
  scope: ChangesFilter;
  /** The authors' IDs whose changes are shown; none chosen, everyone's. */
  editors: readonly string[];
  date: DateFilter;
  /** Only the changes agents made. */
  agents: boolean;
};

export const filtersFor = (scope: ChangesFilter): Filters => ({
  scope,
  editors: [],
  date: 'any',
  agents: false,
});

/** What the server is asked for. */
export function queryOf(scope: ChangesFilter): { sheet?: string; range?: string } {
  if (scope.scope === 'workbook') return {};
  if (scope.scope === 'sheet') return { sheet: scope.sheet };
  return { sheet: scope.sheet, range: scope.range };
}

/** The same server query: the changes fetched for one hold for the other. */
export function sameQuery(a: ChangesFilter, b: ChangesFilter): boolean {
  const [x, y] = [queryOf(a), queryOf(b)];
  return x.sheet === y.sheet && x.range === y.range;
}

const DAY_MS = 86_400_000;

/** The earliest time the date filter shows, or undefined for any time. */
export function dateFrom(date: DateFilter, now = Date.now()): number | undefined {
  if (date === 'any') return undefined;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (date === 'today') return today.getTime();
  return today.getTime() - (date === 'week' ? 6 : 29) * DAY_MS;
}

/** Whether the filters chosen among the fetched changes show this one. */
export function shows(entry: HistoryEntry, filters: Filters, now = Date.now()): boolean {
  if (filters.editors.length > 0 && !filters.editors.includes(entry.author.id)) return false;
  if (filters.agents && !isAgent(entry.author)) return false;
  const from = dateFrom(filters.date, now);
  return from === undefined || entry.at >= from;
}

/**
 * Whether no older change could be shown: the date filter's start is past (changes come newest
 * first), so fetching more would find none to show.
 */
export function pastDate(entries: readonly HistoryEntry[], filters: Filters, now = Date.now()) {
  const from = dateFrom(filters.date, now);
  const oldest = entries.at(-1);
  return from !== undefined && oldest !== undefined && oldest.at < from;
}

/** Whether any filter but the range or sheet is chosen. */
export const narrowed = (filters: Filters) =>
  filters.editors.length > 0 || filters.date !== 'any' || filters.agents;
