// Which of Find and Replace, and the print view is open. One at a time, in each editor.
// It is kept outside React because shortcuts are given only the editor; `SheetPanels` shows it.

import { instanceIn, type InScope, perEditor, Store, useSheetScope, useStore } from './scope.ts';
import { isBuiltIn } from '../extensions/registry.ts';
import type { Shortcut } from './shortcuts.ts';
import { keymapBlocks } from '../keymap/keymap.ts';

export type Panel = 'find' | 'replace' | 'find-all' | 'print' | 'chart' | 'function';

/** `opened` counts openings: opening what is already open brings the keyboard back to it. */
type State = { panel: Panel | undefined; opened: number };

const panelsOf = perEditor(() => ({
  store: new Store<State>({ panel: undefined, opened: 0 }),
  // What was last searched for, in Find and Replace: each tab starts with it.
  query: '',
}));

/** Find and Replace's panels, the built-in Find's (extensions/builtIns.ts). */
const FINDING: readonly Panel[] = ['find', 'replace', 'find-all'];

/** Whether the editor's Find is its own, not replaced by a host's (extensions/builtIns.ts). */
export function findIsBuiltIn(at: InScope): boolean {
  return isBuiltIn(instanceIn(at), 'usual-office.find');
}

export function openPanel(at: InScope, panel: Panel) {
  if (FINDING.includes(panel) && !findIsBuiltIn(at)) return;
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
  {
    command: 'home.find',
    label: 'Find',
    keys: 'mod+f',
    run: (editor) => openPanel(editor, 'find'),
    when: findIsBuiltIn,
  },
  // Ctrl+H elsewhere, ⌘+Shift+H on a Mac (where ⌘+H hides the app).
  {
    command: 'home.replace',
    label: 'Replace',
    keys: ['mod+h', 'mod+shift+h'],
    run: (editor) => openPanel(editor, 'replace'),
    when: findIsBuiltIn,
  },
  {
    command: 'file.print',
    label: 'Print',
    keys: 'mod+p',
    run: (editor) => openPanel(editor, 'print'),
    whileEditing: true,
  },
];

/** The keys `panelShortcuts` handle, for presses outside the cells (in the find box, say). */
export function panelOfKeys(e: KeyboardEvent): Panel | undefined {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  const panel: Panel | undefined =
    key === 'p' && !e.shiftKey
      ? 'print'
      : key === 'f' && !e.shiftKey
        ? 'find'
        : key === 'h'
          ? 'replace'
          : undefined;
  const command = { print: 'file.print', find: 'home.find', replace: 'home.replace' } as const;
  // Unless the host's keymap took the keys or the command away.
  return panel && !keymapBlocks(e, command[panel as keyof typeof command]) ? panel : undefined;
}
