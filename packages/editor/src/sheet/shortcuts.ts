// The editor's keyboard shortcuts. Each feature lists its own in its own file; they are put
// together here. A shortcut runs when the cells have the keyboard (the formula bar's input has
// the focus), before the grid's own keys (arrows, Enter, typing). Each is a command
// (`home.bold`), which the editor's keymap lists and a host may give other keys.

import type { KeyboardEvent } from 'react';

import { macPlatform, normalChords } from '../keymap/chords.ts';
import { type KeyCommand, keymapBlocks } from '../keymap/keymap.ts';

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
  /** The command it runs (`home.bold`): a ribbon control's ID when one does the same. */
  command: string;
  /** Its name in the keymap's list. */
  label: string;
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
      (s.when?.(editor) ?? true) &&
      // Keys a host gave elsewhere, or a command it gave other keys.
      !keymapBlocks(e.nativeEvent, s.command),
  );
  if (found === undefined) return false;
  e.preventDefault();
  found.run(editor);
  return true;
}

/** A sheet's keys as chords (`mod+shift+>` is `Mod+Shift+Period`); a key a Mac's Option types
 * (`≠`) is the same as another of the shortcut's. */
function chordsOf(keys: string | string[], mac: boolean): string[] {
  const list = (typeof keys === 'string' ? [keys] : keys).map((key) =>
    key === ' ' ? 'Space' : key.endsWith('+ ') ? key.slice(0, -1) + 'Space' : key,
  );
  return normalChords(list, mac);
}

const keyCommands = new Map<boolean, KeyCommand[]>();
/** A sheet's shortcuts as the keymap lists them: one command for each ID. */
export function sheetKeyCommands(mac = macPlatform()): readonly KeyCommand[] {
  const made = keyCommands.get(mac);
  if (made) return made;
  const byId = new Map<string, KeyCommand & { keys: string[] }>();
  for (const shortcut of all) {
    const keys = chordsOf(shortcut.keys, mac);
    const known = byId.get(shortcut.command);
    if (known) known.keys.push(...keys.filter((chord) => !known.keys.includes(chord)));
    else
      byId.set(shortcut.command, {
        id: shortcut.command,
        label: shortcut.label,
        group: groupOf(shortcut.command),
        keys,
      });
  }
  // The search box's Alt+Q, which every kind's ribbon has (editor/ribbon/SearchBox.tsx).
  byId.set('file.search', {
    id: 'file.search',
    label: 'Search for tools, help, and more',
    group: 'File',
    keys: normalChords(['Alt+Q'], mac),
  });
  const list = [...byId.values()].filter((command) => command.keys.length > 0);
  keyCommands.set(mac, list);
  return list;
}

/** The ribbon tab a command's ID names, as a group: `home.bold` is Home's. */
function groupOf(id: string): string {
  const tab = id.slice(0, id.indexOf('.'));
  return tab.charAt(0).toUpperCase() + tab.slice(1);
}
