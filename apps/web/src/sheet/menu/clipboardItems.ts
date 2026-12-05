// Cut, copy, paste, paste special; and clearing formats.

import { clearFormatting, copyFromMenu, dismiss, pasteFromMenu, pasteKept } from '../clipboard.ts';
import type { Editor } from '../editor.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { MOD } from '../toolbar/tools.tsx';
import type { MenuEntry } from './entries.ts';

const MAC = MOD === '⌘';
const SHIFT = MAC ? '⇧' : 'Shift+';
const ALT = MAC ? '⌥' : 'Alt+';

// Ctrl+C, X and V (and Ctrl+Shift+V, values only) are the browser's own: the clipboard events
// they fire on the cell input are handled by `clipboardEvents`, as only those can read and
// write the system clipboard without asking.
export const clipboardShortcuts: Shortcut[] = [
  // ⌥V types √ on a Mac.
  { keys: ['mod+alt+v', 'mod+alt+√'], run: (editor) => pasteKept(editor, 'format') },
  { keys: 'mod+\\', run: clearFormatting },
  { keys: 'escape', run: (editor) => void dismiss(editor) },
];

export function clipboardItems(editor: Editor): MenuEntry[] {
  return [
    { label: 'Cut', shortcut: `${MOD}X`, run: () => copyFromMenu(editor, true) },
    { label: 'Copy', shortcut: `${MOD}C`, run: () => copyFromMenu(editor, false) },
    { label: 'Paste', shortcut: `${MOD}V`, run: () => void pasteFromMenu(editor, 'all') },
    {
      label: 'Paste special',
      submenu: [
        {
          label: 'Values only',
          shortcut: `${MOD}${SHIFT}V`,
          run: () => void pasteFromMenu(editor, 'values'),
        },
        {
          label: 'Format only',
          shortcut: `${MOD}${ALT}V`,
          run: () => void pasteFromMenu(editor, 'format'),
        },
        { label: 'Transposed', run: () => void pasteFromMenu(editor, 'transposed') },
        { label: 'Column widths only', run: () => void pasteFromMenu(editor, 'widths') },
        { label: 'All except borders', run: () => void pasteFromMenu(editor, 'noBorders') },
      ],
    },
  ];
}

export function clearFormattingItems(editor: Editor): MenuEntry[] {
  return [{ label: 'Clear formatting', shortcut: `${MOD}\\`, run: () => clearFormatting(editor) }];
}
