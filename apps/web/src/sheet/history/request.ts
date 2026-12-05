// The request to show a file's changes (Review → Show Changes, a cell's menu → Show Changes):
// for the whole workbook, one sheet, or a range of one. Kept outside React, as the comment
// request is (`../comments/threads.ts`), so that the ribbon, the grid's menu and shortcuts can
// ask; the Show Changes pane answers it.

import { useSyncExternalStore } from 'react';

export type ChangesFilter =
  | { scope: 'workbook' }
  | { scope: 'sheet'; sheet: string }
  /** `range` as `A1:D30` or `B2`, on `sheet`. */
  | { scope: 'range'; sheet: string; range: string };

/** `n` counts requests: asking again brings the pane forward again. */
export type ChangesRequest = { filter: ChangesFilter; n: number };

let request: ChangesRequest | undefined;
let count = 0;
const listeners = new Set<() => void>();

export function showChanges(filter: ChangesFilter = { scope: 'workbook' }) {
  count += 1;
  request = { filter, n: count };
  for (const listener of listeners) listener();
}

export function closeChanges() {
  request = undefined;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChangesRequest(): ChangesRequest | undefined {
  return useSyncExternalStore(subscribe, () => request);
}
