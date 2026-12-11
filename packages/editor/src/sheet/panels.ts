// Which of Find and Replace, and the print view is open. One at a time, in each editor.
// It is kept outside React because shortcuts are given only the editor; `SheetPanels` shows it.

import { type InScope, perEditor, Store, useSheetScope, useStore } from './scope.ts';
import type { Shortcut } from './shortcuts.ts';

export type Panel = 'find' | 'replace' | 'find-all' | 'print' | 'chart' | 'function';

/** `opened` counts openings: opening what is already open brings the keyboard back to it. */
type State = { panel: Panel | undefined; opened: number };

const panelsOf = perEditor(() => ({
  store: new Store<State>({ panel: undefined, opened: 0 }),
  // What was last searched for, in Find and Replace: each tab starts with it.
  query: '',
}));

export function openPanel(at: InScope, panel: Panel) {
  const { store } = panelsOf(at);
  store.set({ panel, opened: store.get().opened + 1 });
}

export function switchFindTab(at: InScope, panel: 'find' | 'replace') {
  const { store } = panelsOf(at);
  store.set({ ...store.get(), panel });
}

export function closePanel(at: InScope) {
  const { store } = panelsOf(at);
  if (store.get().panel !== undefined) store.set({ ...store.get(), panel: undefined });
}

/** The panel open in the editor, if any. */
export function openedPanel(at: InScope): Panel | undefined {
  return panelsOf(at).store.get().panel;
}

export function lastQuery(at: InScope) {
  return panelsOf(at).query;
}

export function rememberQuery(at: InScope, text: string) {
  panelsOf(at).query = text;
}

export function usePanel(): State {
  return useStore(panelsOf(useSheetScope()).store);
}

export const panelShortcuts: Shortcut[] = [
  { keys: 'mod+f', run: (editor) => openPanel(editor, 'find') },
  // Ctrl+H elsewhere, ⌘+Shift+H on a Mac (where ⌘+H hides the app).
  { keys: ['mod+h', 'mod+shift+h'], run: (editor) => openPanel(editor, 'replace') },
  { keys: 'mod+p', run: (editor) => openPanel(editor, 'print'), whileEditing: true },
];

/** The keys `panelShortcuts` handle, for presses outside the cells (in the find box, say). */
export function panelOfKeys(e: KeyboardEvent): Panel | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'p' && !e.shiftKey) return 'print';
  if (key === 'f' && !e.shiftKey) return 'find';
  if (key === 'h') return 'replace';
}
