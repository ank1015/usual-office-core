// Cut, copy, paste, paste special; and clearing formats.

import {
  canInsertCopy,
  canPaste,
  clearFormatting,
  copyFromMenu,
  dismiss,
  insertCopy,
  pasteFromMenu,
  pasteKept,
} from '../clipboard.ts';
import type { Editor } from '../editor.tsx';
import { pasteSpecialCommands } from '../pasteCommands.ts';
import { shortcutText } from '../ribbon/menu.tsx';
import type { Shortcut } from '../shortcuts.ts';
import { MOD } from '../toolbar/tools.tsx';
import type { MenuEntry } from './entries.ts';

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
  const insert = canInsertCopy(editor);
  return [
    {
      label: 'Cut',
      icon: 'cut',
      shortcut: shortcutText('mod+x'),
      run: () => copyFromMenu(editor, true),
    },
    {
      label: 'Copy',
      icon: 'copy',
      shortcut: shortcutText('mod+c'),
      run: () => copyFromMenu(editor, false),
    },
    {
      label: 'Paste',
      icon: 'paste',
      shortcut: shortcutText('mod+v'),
      run: () => void pasteFromMenu(editor, 'all'),
    },
    {
      label: 'Paste Special',
      submenu: pasteSpecialCommands.map(({ label, icon, shortcut, mode }) => ({
        label,
        icon,
        ...(shortcut ? { shortcut: shortcutText(shortcut) } : {}),
        ...(canPaste(editor, mode) ? { run: () => void pasteFromMenu(editor, mode) } : {}),
      })),
    },
    {
      label: 'Insert Copied Cells…',
      submenu: [
        {
          label: 'Shift cells right',
          ...(insert ? { run: () => insertCopy(editor, 'right') } : {}),
        },
        {
          label: 'Shift cells down',
          ...(insert ? { run: () => insertCopy(editor, 'down') } : {}),
        },
      ],
    },
  ];
}

export function clearFormattingItems(editor: Editor): MenuEntry[] {
  return [{ label: 'Clear formatting', shortcut: `${MOD}\\`, run: () => clearFormatting(editor) }];
}
