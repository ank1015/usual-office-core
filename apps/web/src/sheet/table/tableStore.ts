// Which of the tables' menus and dialogs is open, and which table's name is being edited in its
// tab. Kept outside React, as `panels.ts` is, because the cells, the tabs and the shortcuts
// open them from different places; `TablePopups` shows them.

import { useSyncExternalStore } from 'react';

/** Where a popup opens: under a box, in window pixels. */
export type Anchor = { left: number; top: number; bottom: number };

export type TablePopup =
  | { kind: 'tableMenu'; table: string; at: Anchor }
  | { kind: 'columnMenu'; table: string; column: number; at: Anchor }
  | { kind: 'picker'; table: string; row: number; col: number; at: Anchor }
  | { kind: 'settings'; table: string }
  | { kind: 'editDropdown'; table: string; column: number };

type State = { popup: TablePopup | undefined; renaming: string | undefined };

let state: State = { popup: undefined, renaming: undefined };
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

export function openTablePopup(popup: TablePopup) {
  set({ ...state, popup });
}

export function tablePopup() {
  return state.popup;
}

export function closeTablePopup() {
  if (state.popup !== undefined) set({ ...state, popup: undefined });
}

/** Starts (a table's ID) or ends (`undefined`) editing a table's name in its tab. */
export function setRenaming(table: string | undefined) {
  set({ ...state, renaming: table });
}

export function anchorOf(el: Element): Anchor {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, bottom: r.bottom };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTableStore(): State {
  return useSyncExternalStore(subscribe, () => state);
}
