// Group and Ungroup, as Excel's (spec/reference/excel, 22): whole rows or columns selected are
// grouped (ungrouped) at once; any other selection asks which, in Excel's Group dialog. Auto
// Outline groups the details summary formulas add up; Clear Outline removes every group.

import type { DataAxis } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { openDialog, RibbonDialog } from '../controls.tsx';
import { openMessage } from './message.tsx';

/** The axis the selection is whole lines of, if it is. */
function wholeAxis(editor: Editor): DataAxis | undefined {
  const { last } = editor.selection;
  const { rowCount, columnCount } = editor.view.layout;
  if (last.startCol === 0 && last.endCol === columnCount - 1) return 'rows';
  if (last.startRow === 0 && last.endRow === rowCount - 1) return 'columns';
  return undefined;
}

function change(editor: Editor, kind: 'groupLines' | 'ungroupLines', axis: DataAxis) {
  const { last } = editor.selection;
  const [start, end] =
    axis === 'rows' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
  editor.apply({ type: kind, sheet: editor.sheet, axis, start, end, id: crypto.randomUUID() });
  editor.focusGrid();
}

function ask(editor: Editor, kind: 'groupLines' | 'ungroupLines') {
  const axis = wholeAxis(editor);
  if (axis !== undefined) return change(editor, kind, axis);
  openDialog((close) => <AxisDialog kind={kind} close={close} />);
}

export const groupLines = (editor: Editor) => ask(editor, 'groupLines');
export const ungroupLines = (editor: Editor) => ask(editor, 'ungroupLines');

function AxisDialog({ kind, close }: { kind: 'groupLines' | 'ungroupLines'; close: () => void }) {
  const editor = useEditor();
  const [axis, setAxis] = useState<DataAxis>('rows');
  const title = kind === 'groupLines' ? 'Group' : 'Ungroup';
  return (
    <RibbonDialog
      title={title}
      close={close}
      action="OK"
      className="x-axis-dialog"
      submit={() => {
        close();
        change(editor, kind, axis);
      }}
    >
      <fieldset className="x-radios">
        <legend>{title}</legend>
        {(
          [
            ['rows', 'Rows'],
            ['columns', 'Columns'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="x-check">
            <input
              type="radio"
              name="outline-axis"
              checked={axis === value}
              onChange={() => setAxis(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </RibbonDialog>
  );
}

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
    openMessage('Auto Outline', 'Cannot create an outline.');
  }
}

export function clearOutline(editor: Editor) {
  editor.apply({ type: 'clearOutline', sheet: editor.sheet });
  editor.focusGrid();
}
