// The Data ribbon's explicit row and column commands and the workbook's outline operations.

import type { DataAxis } from '@usual-office/core/sheets';

import type { Editor } from '../../editor.tsx';
import { openMessage } from './message.tsx';

function change(editor: Editor, kind: 'groupLines' | 'ungroupLines', axis: DataAxis) {
  const { last } = editor.selection;
  const [start, end] =
    axis === 'rows' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
  editor.apply({ type: kind, sheet: editor.sheet, axis, start, end, id: crypto.randomUUID() });
  editor.focusGrid();
}

export const groupLines = (editor: Editor, axis: DataAxis) => change(editor, 'groupLines', axis);
export const ungroupLines = (editor: Editor, axis: DataAxis) =>
  change(editor, 'ungroupLines', axis);

export function autoOutline(editor: Editor) {
  const { last } = editor.selection;
  const one = last.startRow === last.endRow && last.startCol === last.endCol;
  const applied = editor.apply({
    type: 'autoOutline',
    sheet: editor.sheet,
    ...(one ? {} : { range: last }),
    id: crypto.randomUUID(),
  });
  if (applied) editor.focusGrid();
  else {
    // Excel says so in a message box, not as a refused change.
    editor.setError(undefined);
    openMessage(editor, 'Auto Outline', 'Cannot create an outline.');
  }
}

export function clearOutline(editor: Editor) {
  editor.apply({ type: 'clearOutline', sheet: editor.sheet });
  editor.focusGrid();
}
