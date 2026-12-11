// Formulas' keys, as Excel's: Show Formulas (Ctrl+`, ⌘`), Calculate Workbook (F9), Calculate
// Sheet (Shift+F9), Insert Function (Shift+F3) and Name Manager (Ctrl+F3, ⌘F3).

import type { Shortcut } from '../../shortcuts.ts';
import { openInsertFunction } from './InsertFunction.tsx';
import { openNameManager } from './definedNames.ts';

export const formulasShortcuts: Shortcut[] = [
  { keys: 'mod+`', run: (editor) => editor.setShowFormulas(!editor.showFormulas) },
  { keys: 'f9', run: (editor) => editor.apply({ type: 'calculateWorkbook' }) },
  {
    keys: 'shift+f9',
    run: (editor) => editor.apply({ type: 'calculateSheet', sheet: editor.sheet }),
  },
  { keys: 'shift+f3', run: (editor) => openInsertFunction(editor) },
  { keys: 'mod+f3', run: (editor) => openNameManager(editor) },
];
