// Which of Find and Replace, and the print view is open. One at a time.
// It is kept outside React because shortcuts are given only the editor; `SheetPanels` shows it.

import { useSyncExternalStore } from 'react';

import type { Shortcut } from './shortcuts.ts';

export type Panel = 'find' | 'replace' | 'find-all' | 'print' | 'chart' | 'function';

/** `opened` counts openings: opening what is already open brings the keyboard back to it. */
type State = { panel: Panel | undefined; opened: number };

let state: State = { panel: undefined, opened: 0 };
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

export function openPanel(panel: Panel) {
  set({ panel, opened: state.opened + 1 });
}

export function switchFindTab(panel: 'find' | 'replace') {
  set({ ...state, panel });
}

export function closePanel() {
  if (state.panel !== undefined) set({ ...state, panel: undefined });
}

// What was last searched for, in Find and Replace: each tab starts with it.
let query = '';

export function lastQuery() {
  return query;
}

export function rememberQuery(text: string) {
  query = text;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePanel(): State {
  return useSyncExternalStore(subscribe, () => state);
}

export const panelShortcuts: Shortcut[] = [
  { keys: 'mod+f', run: () => openPanel('find') },
  // Ctrl+H elsewhere, ⌘+Shift+H on a Mac (where ⌘+H hides the app).
  { keys: ['mod+h', 'mod+shift+h'], run: () => openPanel('replace') },
  { keys: 'mod+p', run: () => openPanel('print'), whileEditing: true },
];

/** The keys `panelShortcuts` handle, for presses outside the cells (in the find box, say). */
export function panelOfKeys(e: KeyboardEvent): Panel | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'p' && !e.shiftKey) return 'print';
  if (key === 'f' && !e.shiftKey) return 'find';
  if (key === 'h') return 'replace';
}
