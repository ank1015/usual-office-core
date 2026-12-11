// Cut, copy, paste, paste special; and clearing formats.

import { selectionEditable } from '../protection/policy.ts';
import {
  canPaste,
  clearFormatting,
  copyFromMenu,
  dismiss,
  pasteFromMenu,
  pasteKept,
} from '../clipboard.ts';
import type { Editor } from '../editor.tsx';
import { pasteSpecialCommands } from '../pasteCommands.ts';
import { shortcutText } from '../../editor/ribbon/menu.tsx';
import type { Shortcut } from '../shortcuts.ts';
import type { MenuEntry } from './entries.ts';

// Ctrl+C, X and V (and Ctrl+Shift+V, values only) are the browser's own: the clipboard events
// they fire on the cell input are handled by `clipboardEvents`, as only those can read and
// write the system clipboard without asking.
export const clipboardShortcuts: Shortcut[] = [
  // ⌥V types √ on a Mac.
  {
    command: 'home.paste-formatting',
    label: 'Paste Formatting',
    keys: ['mod+alt+v', 'mod+alt+√'],
    run: (editor) => pasteKept(editor, 'format'),
  },
  {
    command: 'home.clear-formatting',
    label: 'Clear Formatting',
    keys: 'mod+\\',
    run: clearFormatting,
  },
  {
    command: 'home.cancel-copy',
    label: 'Cancel copy or cut',
    keys: 'escape',
    run: (editor) => void dismiss(editor),
  },
];

export function clipboardItems(editor: Editor): MenuEntry[] {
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
  ];
}
