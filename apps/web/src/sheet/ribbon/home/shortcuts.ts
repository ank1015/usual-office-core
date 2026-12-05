// Home's keys: undo and redo, the format keys (`format.ts`), and Excel's AutoSum (Alt+=,
// Option+= on a Mac) and Go To (Ctrl+G, ⌘G).

import type { Shortcut } from '../../shortcuts.ts';
import { alignShortcuts, numberShortcuts, textShortcuts } from './format.ts';
import { autoSum, openGoTo } from './menus.tsx';

export const homeShortcuts: Shortcut[] = [
  { keys: 'mod+z', run: (editor) => editor.undo() },
  { keys: ['mod+shift+z', 'mod+y'], run: (editor) => editor.redo() },
  ...numberShortcuts,
  ...textShortcuts,
  ...alignShortcuts,
  // Option+= types ≠ on a Mac.
  { keys: ['alt+=', 'alt+≠'], run: (editor) => autoSum(editor, 'SUM') },
  { keys: 'mod+g', run: () => openGoTo() },
];
