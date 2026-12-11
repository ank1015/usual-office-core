// The workbook's sheets engine open in this page, for the resolver (LINK-RESOLVE-001): a sheet
// is read as it is now, without waiting for a save, and Copy Link makes its anchors with an
// ordinary edit of the sheets.

import type { Op, Sheets } from '@usual-office/core/sheets';
import type { SheetTab } from './sheetSources.ts';

export type LiveSheets = {
  book: string;
  workbook: Sheets;
  /** The workbook's sheet tabs as listed now. */
  tabs: () => SheetTab[];
  /** Applies an edit of the sheets as the person's own, undoable; false when refused. */
  apply: (ops: Op[]) => boolean;
  /** Called after every change of the engine, its own and one read from another tab. */
  subscribe: (listener: () => void) => () => void;
};

// Each workbook whose sheets are open in this page, the last opened last. Keyed by workbook:
// two editors of one workbook share its one copy (`acquire`), and editors of others each have
// their own entry, so the resolver reads each workbook's own sheets.
const lives: LiveSheets[] = [];
const switched = new Set<() => void>();

/** Makes a workbook's sheets live in this page until the returned function is called. */
export function setLiveSheets(next: LiveSheets) {
  lives.push(next);
  for (const listener of switched) listener();
  return () => {
    const at = lives.indexOf(next);
    if (at === -1) return;
    lives.splice(at, 1);
    for (const listener of switched) listener();
  };
}

/** Calls `listener` when sheets become live or stop being live. */
export function onLiveSheets(listener: () => void) {
  switched.add(listener);
  return () => {
    switched.delete(listener);
  };
}

function liveOf(book: string): LiveSheets | undefined {
  return lives.findLast((l) => l.book === book);
}

/** The workbook whose sheets were opened last in this page, if any. */
export function liveBook() {
  return lives.at(-1)?.book;
}

/** The live sheets and the tab, when `part` is a sheet tab of `book` open in this page. */
export function liveSheet(book: string, part: string | undefined) {
  const live = liveOf(book);
  if (!live || !part) return undefined;
  const tab = live.tabs().find((t) => t.id === part);
  return tab && { live, tab };
}

/** The tab of a sheet of a live workbook, by the sheet's ID. */
export function liveTabOf(book: string, sheet: string) {
  return liveOf(book)
    ?.tabs()
    .find((t) => t.sheet === sheet);
}
