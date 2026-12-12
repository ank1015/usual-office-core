// Formulas' keys, as Excel's: Show Formulas (Ctrl+`, ⌘`), Calculate Workbook (F9), Calculate
// Sheet (Shift+F9), Insert Function (Shift+F3) and Name Manager (Ctrl+F3, ⌘F3).

import type { Shortcut } from '../../shortcuts.ts';
import { openInsertFunction } from './InsertFunction.tsx';
import { openNameManager } from './definedNames.ts';

export const formulasShortcuts: Shortcut[] = [
  {
    command: 'formulas.show-formulas',
    label: 'Show Formulas',
    keys: 'mod+`',
    run: (editor) => editor.setShowFormulas(!editor.showFormulas),
  },
  {
    command: 'formulas.calculate-workbook',
    label: 'Calculate Workbook',
    keys: 'f9',
    run: (editor) => editor.apply({ type: 'calculateWorkbook' }),
  },
  {
    command: 'formulas.calculate-sheet',
    label: 'Calculate Sheet',
    keys: 'shift+f9',
    run: (editor) => editor.apply({ type: 'calculateSheet', sheet: editor.sheet }),
  },
  {
    command: 'formulas.insert-function',
    label: 'Insert Function',
    keys: 'shift+f3',
    run: (editor) => openInsertFunction(editor),
  },
  {
    command: 'formulas.name-manager',
    label: 'Name Manager',
    keys: 'mod+f3',
    run: (editor) => openNameManager(editor),
  },
];
