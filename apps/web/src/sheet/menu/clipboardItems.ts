// Cut, copy, paste, paste special; and clearing formats.

import { selectionEditable, protectedSheet } from '../protection/policy.ts';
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

export function clipboardItems(editor: Editor, allowInsert = true): MenuEntry[] {
  const insert = !protectedSheet(editor) && canInsertCopy(editor);
  return [
    {
      label: 'Cut',
      disabled: !selectionEditable(editor),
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
      disabled: !selectionEditable(editor),
      icon: 'paste',
      shortcut: shortcutText('mod+v'),
      run: () => void pasteFromMenu(editor, 'all'),
    },
    {
      label: 'Paste Special',
      icon: 'paste',
      submenu: pasteSpecialCommands.map(({ label, icon, shortcut, mode }) => ({
        label,
        icon,
        ...(shortcut ? { shortcut: shortcutText(shortcut) } : {}),
        ...(canPaste(editor, mode) ? { run: () => void pasteFromMenu(editor, mode) } : {}),
      })),
    },
    ...(allowInsert
      ? [
          {
            label: 'Insert Copied Cells…',
            icon: 'insert-copied',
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
        ]
      : []),
  ];
}
