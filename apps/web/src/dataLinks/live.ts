// The workbook's sheets engine open in this page, for the resolver (LINK-RESOLVE-001): a sheet
// is read as it is now, without waiting for a save, and Copy Link makes its anchors with an
// ordinary edit of the sheets.

import type { Op, Workbook } from '@usual-office/core/sheets';
import type { SheetTab } from './sheetSources.ts';

export type LiveSheets = {
  book: string;
  workbook: Workbook;
  /** The workbook's sheet tabs as listed now. */
  tabs: () => SheetTab[];
  /** Applies an edit of the sheets as the person's own, undoable; false when refused. */
  apply: (ops: Op[]) => boolean;
  /** Called after every change of the engine, its own and one read from another tab. */
  subscribe: (listener: () => void) => () => void;
};

let live: LiveSheets | undefined;
const switched = new Set<() => void>();

/** Makes the page's sheets the live ones until the returned function is called. */
export function setLiveSheets(next: LiveSheets) {
  live = next;
  for (const listener of switched) listener();
  return () => {
    if (live !== next) return;
    live = undefined;
    for (const listener of switched) listener();
  };
}

/** Calls `listener` when the page's sheets become live or stop being live. */
export function onLiveSheets(listener: () => void) {
  switched.add(listener);
  return () => {
    switched.delete(listener);
  };
}

/** The workbook whose sheets are open in this page, if any. */
export function liveBook() {
  return live?.book;
}

/** The live sheets and the tab, when `part` is a sheet tab of `book` open in this page. */
export function liveSheet(book: string, part: string | undefined) {
  if (!live || live.book !== book || !part) return undefined;
  const tab = live.tabs().find((t) => t.id === part);
  return tab && { live, tab };
}

/** The tab of a sheet of the live workbook, by the sheet's ID. */
export function liveTabOf(book: string, sheet: string) {
  return live?.book === book ? live.tabs().find((t) => t.sheet === sheet) : undefined;
}

/** The live sheet tab with this name (without case), for a typed address. */
export function liveSheetNamed(book: string, name: string) {
  if (!live || live.book !== book) return undefined;
  const lower = name.toLowerCase();
  const tab = live.tabs().find((t) => t.name.toLowerCase() === lower);
  return tab && { live, tab };
}
