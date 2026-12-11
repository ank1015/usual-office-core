// The option picker and editor for dropdown columns in existing workbooks.

import { useSyncExternalStore } from 'react';

/** Where a popup opens: under a box, in window pixels. */
export type Anchor = { left: number; top: number; bottom: number };

export type TablePopup =
  | { kind: 'picker'; table: string; row: number; col: number; at: Anchor }
  | { kind: 'editDropdown'; table: string; column: number };

type State = { popup: TablePopup | undefined };

let state: State = { popup: undefined };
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
