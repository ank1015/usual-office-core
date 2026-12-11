// The request to show a file's changes (Review → Show Changes, a cell's menu → Show Changes):
// for the whole workbook, one sheet, or a range of one. Kept outside React, as the comment
// request is (`../comments/threads.ts`), so that the ribbon, the grid's menu and shortcuts can
// ask; the Show Changes pane answers it. Each editor has its own (`scope.ts`).

import { instanceIn, type InScope, perEditor, Store, useSheetScope, useStore } from '../scope.ts';
import { isBuiltIn } from '../../extensions/registry.ts';

export type ChangesFilter =
  | { scope: 'workbook' }
  | { scope: 'sheet'; sheet: string }
  /** `range` as `A1:D30` or `B2`, on `sheet`. */
  | { scope: 'range'; sheet: string; range: string };

/** `n` counts requests: asking again brings the pane forward again. */
export type ChangesRequest = { filter: ChangesFilter; n: number };

const requestsOf = perEditor(() => ({
  store: new Store<ChangesRequest | undefined>(undefined),
  count: 0,
}));

/** Asks for the Show Changes pane: none while a host replaces the built-in changes
 * (extensions/builtIns.ts). */
export function showChanges(at: InScope, filter: ChangesFilter = { scope: 'workbook' }) {
  if (!isBuiltIn(instanceIn(at), 'usual-office.changes')) return;
  const requests = requestsOf(at);
  requests.count += 1;
  requests.store.set({ filter, n: requests.count });
}

export function closeChanges(at: InScope) {
  requestsOf(at).store.set(undefined);
}

export function useChangesRequest(): ChangesRequest | undefined {
  return useStore(requestsOf(useSheetScope()).store);
}
