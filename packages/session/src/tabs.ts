// The tab structure a workbook's grids imply (CHANGE-BOOK-004), and the book operations between
// two lists of tabs: for an editor that changes the tabs, or the grids, and brings the other along.

import type { BookOp, BookValue, Tab } from '@usual-office/core/book';
import type { Sheets } from '@usual-office/core/sheets';

/** The grid sheets as the book model checks its sheet tabs against them (CHANGE-BOOK-004). */
export function gridSheets(grids: Pick<Sheets, 'sheets'>) {
  return grids
    .sheets()
    .map(({ id, name, color, hidden }) => ({ id, name, hidden, ...(color && { color }) }));
}

type GridSheet = { id: string; name: string; color?: string | null; hidden: boolean };

/**
 * The book operations that bring the sheet tabs to the grids' sheets (CHANGE-BOOK-004), for an
 * edit made in the grids: a removed sheet's tab goes; a new sheet's tab is added after the tab
 * of the sheet before it (in its group when the tabs around it share one); names, colours and
 * hidden state follow; and the sheet tabs take the grids' order, in the places sheet tabs had.
 */
export function bookOpsForGrids(
  value: BookValue,
  grids: readonly GridSheet[],
  tabId: () => string = () => crypto.randomUUID(),
): BookOp[] {
  const ops: BookOp[] = [];
  const bySheet = new Map(grids.map((g) => [g.id, g]));
  let tabs: Tab[] = value.tabs.map((t) => ({ ...t }));
  for (const t of tabs)
    if (t.kind === 'sheet' && !bySheet.has(t.part ?? '')) ops.push({ type: 'removeTab', id: t.id });
  tabs = tabs.filter((t) => t.kind !== 'sheet' || bySheet.has(t.part ?? ''));
  for (const t of tabs) {
    const g = t.kind === 'sheet' ? bySheet.get(t.part ?? '') : undefined;
    if (!g) continue;
    if (t.name !== g.name) ops.push({ type: 'renameTab', id: t.id, name: g.name });
    if ((t.color ?? null) !== (g.color ?? null))
      ops.push({ type: 'setTabColor', id: t.id, color: g.color ?? null });
    if (!!t.hidden !== g.hidden) ops.push({ type: 'setTabHidden', id: t.id, hidden: g.hidden });
  }
  const tabOf = (sheet: string) => tabs.find((t) => t.part === sheet);
  for (const [i, g] of grids.entries()) {
    if (tabOf(g.id)) continue;
    const before = grids
      .slice(0, i)
      .toReversed()
      .map((s) => tabOf(s.id))
      .find(Boolean);
    const after = grids
      .slice(i + 1)
      .map((s) => tabOf(s.id))
      .find(Boolean);
    const at = before ? tabs.indexOf(before) + 1 : after ? tabs.indexOf(after) : tabs.length;
    const left = tabs[at - 1]?.group;
    const right = tabs[at]?.group;
    const group = left && right && left.id === right.id ? left : undefined;
    const tab: Tab = {
      id: tabId(),
      kind: 'sheet',
      name: g.name,
      part: g.id,
      ...(group && { group }),
      ...(g.color && { color: g.color }),
      ...(g.hidden && { hidden: true }),
    };
    tabs.splice(at, 0, tab);
    ops.push({ type: 'addTab', tab, at });
  }
  // The sheet tabs in the grids' order, in the places sheet tabs have, each taking the group
  // of the place it takes so that groups stay together.
  const places = tabs.flatMap((t, i) => (t.kind === 'sheet' ? [i] : []));
  const target = [...tabs];
  const groups = places.map((i) => tabs[i]?.group);
  for (const [n, g] of grids.entries()) {
    const place = places[n];
    const tab = tabOf(g.id);
    if (place === undefined || !tab) continue;
    target[place] = tab;
  }
  for (const [i, t] of target.entries()) {
    if (tabs[i]?.id === t.id) continue;
    const from = tabs.findIndex((x) => x.id === t.id);
    tabs.splice(from, 1);
    tabs.splice(i, 0, t);
    ops.push({ type: 'moveTab', id: t.id, to: i });
  }
  for (const [n, place] of places.entries()) {
    const tab = target[place];
    const group = groups[n];
    if (tab && (tab.group?.id ?? null) !== (group?.id ?? null))
      ops.push({ type: 'setTabGroup', id: tab.id, group: group ?? null });
  }
  return ops;
}

/** A tab as a list of records gives it: what `bookOpsBetween` compares. */
export type TabState = Tab;

/**
 * The book operations that make the tabs `before` into `after` (both in order): tabs removed,
 * groups renamed, names, colours, hidden state and groups set, tabs added and moved.
 */
export function bookOpsBetween(before: readonly Tab[], after: readonly Tab[]): BookOp[] {
  const ops: BookOp[] = [];
  const kept = new Set(after.map((t) => t.id));
  const was = new Map(before.map((t) => [t.id, t]));
  for (const t of before) if (!kept.has(t.id)) ops.push({ type: 'removeTab', id: t.id });
  const list = before.map((t) => t.id).filter((id) => kept.has(id));
  const groupNames = new Map<string, string>();
  for (const t of before) if (t.group) groupNames.set(t.group.id, t.group.name);
  const renamed = new Set<string>();
  for (const t of after) {
    const g = t.group;
    if (!g || renamed.has(g.id)) continue;
    const name = groupNames.get(g.id);
    if (name !== undefined && name !== g.name) {
      ops.push({ type: 'renameGroup', id: g.id, name: g.name });
      renamed.add(g.id);
    }
  }
  for (const t of after) {
    const old = was.get(t.id);
    if (!old) continue;
    if (old.name !== t.name) ops.push({ type: 'renameTab', id: t.id, name: t.name });
    if ((old.color ?? null) !== (t.color ?? null))
      ops.push({ type: 'setTabColor', id: t.id, color: t.color ?? null });
    if (!!old.hidden !== !!t.hidden)
      ops.push({ type: 'setTabHidden', id: t.id, hidden: !!t.hidden });
    if ((old.group?.id ?? null) !== (t.group?.id ?? null))
      ops.push({ type: 'setTabGroup', id: t.id, group: t.group ?? null });
  }
  for (const [i, t] of after.entries()) {
    if (!was.has(t.id)) {
      ops.push({ type: 'addTab', tab: t, at: i });
      list.splice(i, 0, t.id);
    } else if (list[i] !== t.id) {
      list.splice(list.indexOf(t.id), 1);
      list.splice(i, 0, t.id);
      ops.push({ type: 'moveTab', id: t.id, to: i });
    }
  }
  return ops;
}
