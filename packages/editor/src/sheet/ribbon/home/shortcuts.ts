// Home's keys: undo and redo, the format keys (`format.ts`), and Excel's AutoSum (Alt+=,
// Option+= on a Mac) and Go To (Ctrl+G, ⌘G).

import type { Shortcut } from '../../shortcuts.ts';
import { alignShortcuts, numberShortcuts, textShortcuts } from './format.ts';
import { openFormatCells } from './formatCells.ts';
import { autoSum, insertSheet, openGoTo } from './menus.tsx';
import { findIsBuiltIn } from '../../panels.ts';

export const homeShortcuts: Shortcut[] = [
  { keys: 'mod+z', run: (editor) => editor.undo() },
  { keys: ['mod+shift+z', 'mod+y'], run: (editor) => editor.redo() },
  ...numberShortcuts,
  { keys: 'mod+1', run: (editor) => openFormatCells(editor, 'number') },
  ...textShortcuts,
  ...alignShortcuts,
  // Option+= types ≠ on a Mac.
  { keys: ['alt+=', 'alt+≠', 'mod+shift+t'], run: (editor) => autoSum(editor, 'SUM') },
  { keys: 'shift+f11', run: insertSheet },
  { keys: 'mod+g', run: (editor) => openGoTo(editor), when: findIsBuiltIn },
];
