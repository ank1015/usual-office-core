// Insert › Slicer: Excel's Insert Slicers dialog, for the selected PivotTable or the table the
// active cell is in. A checkbox for each field; OK makes a slicer of each checked one, placed
// over the cells beside the selection, each a little lower and to the right of the one before.

import type { Op, Slicer } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { tableAt } from '../../table/tableModel.ts';
import { sheetTables } from '../../table/tableActions.ts';
import { openDialog, RibbonDialog } from '../controls.tsx';
import { objects } from './objectStore.ts';

/** Excel's slicer size: 1.8 in × 2.5 in. */
export const SLICER_SIZE = { width: 173, height: 240 };

/** What a slicer would be for: the selected PivotTable, else the active cell's table. */
export function slicerSource(
  editor: Editor,
):
  | { type: 'pivot'; id: string; fields: string[] }
  | { type: 'table'; id: string; fields: string[] }
  | undefined {
  const pivot = objects().pivot;
  if (pivot !== undefined && editor.workbook.pivotTables(editor.sheet).some((p) => p.id === pivot))
    return {
      type: 'pivot',
      id: pivot,
      fields: editor.workbook.pivotData(editor.sheet, pivot).fields,
    };
  const { row, col } = editor.selection.active;
  const table = tableAt(sheetTables(editor), row, col);
  if (table !== undefined)
    return { type: 'table', id: table.id, fields: table.columns.map((c) => c.name) };
  return undefined;
}

export function openInsertSlicers(editor: Editor) {
  const source = slicerSource(editor);
  if (source === undefined) return;
  openDialog((close) => <InsertSlicers close={close} source={source} />);
}

function InsertSlicers({
  close,
  source,
}: {
  close: () => void;
  source: NonNullable<ReturnType<typeof slicerSource>>;
}) {
  const editor = useEditor();
  const [checked, setChecked] = useState<number[]>([]);

  function submit() {
    const { row, col } = editor.selection.active;
    const { columnCount } = editor.view.layout;
    const ops: Op[] = checked.map((field, i): Op => {
      const slicer: Slicer = {
        id: crypto.randomUUID(),
        pivots: source.type === 'pivot' ? [source.id] : [],
        ...(source.type === 'table' ? { table: source.id } : {}),
        field,
        selected: [],
        anchor: { row, col: Math.min(col + 1, columnCount - 1), dx: 16 + 28 * i, dy: 28 * i },
        ...SLICER_SIZE,
      };
      return { type: 'setSlicer', sheet: editor.sheet, slicer };
    });
    if (ops.length === 0 || editor.apply(ops)) {
      close();
      editor.focusGrid();
    }
  }

  return (
    <RibbonDialog
      title="Insert Slicers"
      close={close}
      action="OK"
      submit={submit}
      className="insert-slicers-dialog"
    >
      <div className="insert-slicer-fields" role="group" aria-label="Fields">
        {source.fields.map((name, field) => (
          <label key={field} className="insert-check">
            <input
              type="checkbox"
              checked={checked.includes(field)}
              onChange={(e) =>
                setChecked((list) =>
                  e.target.checked
                    ? [...list, field].toSorted((a, b) => a - b)
                    : list.filter((f) => f !== field),
                )
              }
            />
            {name}
          </label>
        ))}
      </div>
    </RibbonDialog>
  );
}
