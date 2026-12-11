// The editor's keyboard shortcuts. Each feature lists its own in its own file; they are put
// together here. A shortcut runs when the cells have the keyboard (the formula bar's input has
// the focus), before the grid's own keys (arrows, Enter, typing).

import type { KeyboardEvent } from 'react';

import { commentShortcuts } from './comments/threads.ts';
import type { Editor } from './editor.tsx';
import { fillShortcuts } from './fill/fill.ts';
import { gridMenuShortcuts } from './menu/GridMenu.tsx';
import { linkShortcuts } from './ribbon/insert/InsertLink.tsx';
import { panelShortcuts } from './panels.ts';
import { spellingShortcuts } from './proofing/SpellingPane.tsx';
import { filterShortcuts } from './filter/sheetFilter.ts';
import { dataShortcuts } from './ribbon/data/shortcuts.ts';
import { formulasShortcuts } from './ribbon/formulas/shortcuts.ts';
import { helpShortcuts } from './ribbon/HelpRibbon.tsx';
import { homeShortcuts } from './ribbon/home/shortcuts.ts';
import { tableShortcuts } from './table/tableActions.ts';

export type Shortcut = {
  /**
   * The keys, as `mod+shift+z`: `mod` is ⌘ on a Mac and Ctrl elsewhere, then `alt`, `shift`,
   * then the key as `KeyboardEvent.key` gives it, in lower case (`z`, `enter`, `\\`).
   */
  keys: string | string[];
  run: (editor: Editor) => void;
  /** Whether it also runs while a cell is being edited. */
  whileEditing?: boolean;
  /** When it applies; without it, always. A key it does not apply to does what it would. */
  when?: (editor: Editor) => boolean;
};

const all: Shortcut[] = [
  // First: Alt+↓ opens a validation list only in a cell that has one, else goes on to the next
  ...dataShortcuts,
  ...helpShortcuts,
  ...homeShortcuts,
  ...formulasShortcuts,
  ...filterShortcuts,
  ...gridMenuShortcuts,
  ...panelShortcuts,
  ...fillShortcuts,
  ...commentShortcuts,
  ...spellingShortcuts,
  ...linkShortcuts,
  ...tableShortcuts,
];

function keysOf(e: KeyboardEvent) {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  parts.push(e.key.toLowerCase());
  return parts.join('+');
}

/** Runs the shortcut the key press is, if any, and says whether it did. */
export function runShortcut(e: KeyboardEvent, editor: Editor, editing: boolean): boolean {
  const pressed = keysOf(e);
  const found = all.find(
    (s) =>
      (typeof s.keys === 'string' ? [s.keys] : s.keys).includes(pressed) &&
      (!editing || s.whileEditing === true) &&
      (s.when?.(editor) ?? true),
  );
  if (found === undefined) return false;
  e.preventDefault();
  found.run(editor);
  return true;
}
