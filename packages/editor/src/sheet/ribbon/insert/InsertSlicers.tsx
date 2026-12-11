// Insert › Slicer: Excel's Insert Slicers dialog, for the selected PivotTable or the table the
// active cell is in. A checkbox for each field; OK makes a slicer of each checked one, placed
// over the cells beside the selection, each a little lower and to the right of the one before.

import type { Op, Slicer } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { tableAt } from '../../table/tableModel.ts';
import { sheetTables } from '../../table/tableActions.ts';
import { readKinds, sourceOf } from './pivot/model.ts';
import { reportLayout } from './pivot/fit.ts';
import { objects } from './objectStore.ts';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';

/** Excel's slicer size: 1.8 in × 2.5 in. */
export const SLICER_SIZE = { width: 173, height: 240 };

/** What a slicer would be for: the selected PivotTable, else the active cell's table. */
export function slicerSource(
  editor: Editor,
):
  | { type: 'pivot'; id: string; fields: string[] }
  | { type: 'table'; id: string; fields: string[] }
  | undefined {
  const pivot = objects(editor).pivot;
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

export function openInsertSlicers(editor: Editor, timeline = false) {
  const source = slicerSource(editor);
  if (source === undefined) return;
  openDialog(editor, (close) => (
    <InsertSlicers close={close} source={source} timeline={timeline} />
  ));
}

function InsertSlicers({
  close,
  source,
  timeline,
}: {
  close: () => void;
  timeline: boolean;
  source: NonNullable<ReturnType<typeof slicerSource>>;
}) {
  const editor = useEditor();
  const [checked, setChecked] = useState<number[]>([]);

  const owner = timeline
    ? editor.workbook.pivotTables(editor.sheet).find((p) => p.id === source.id)
    : undefined;
  const kinds = owner
    ? readKinds(editor.workbook, sourceOf(editor, owner), editor.version)
    : undefined;
  const fields = source.fields
    .map((name, field) => ({ name, field }))
    .filter((f) => !timeline || kinds?.(f.field) === 'date');
  function submit() {
    const { workbook, sheet } = editor;
    const { columnCount, rowCount } = editor.view.layout;
    const table =
      source.type === 'table'
        ? sheetTables(editor).find((item) => item.id === source.id)
        : undefined;
    const pivot =
      source.type === 'pivot'
        ? workbook.pivotTables(sheet).find((item) => item.id === source.id)
        : undefined;
    const report = pivot ? reportLayout(pivot, workbook.pivotData(sheet, pivot.id)) : undefined;
    const firstRow = table?.range.startRow ?? pivot?.anchor.row ?? editor.selection.active.row;
    const firstCol = table?.range.startCol ?? pivot?.anchor.col ?? editor.selection.active.col;
    const right = table
      ? table.range.endCol + 1
      : firstCol + (report?.placeholder === false ? report.columns : 4);
    const below = table
      ? table.range.endRow + 1
      : firstRow + (report?.placeholder === false ? report.rows.length : 5);
    const row = right < columnCount ? firstRow : Math.min(below, rowCount - 1);
    const col = right < columnCount ? right : firstCol;
    const ops: Op[] = checked.map((field, i): Op => {
      const slicer: Slicer = {
        id: crypto.randomUUID(),
        pivots: source.type === 'pivot' ? [source.id] : [],
        ...(source.type === 'table' ? { table: source.id } : {}),
        field,
        selected: [],
        anchor: { row, col, dx: 16 + 28 * i, dy: 28 * i },
        ...(timeline
          ? { width: 360, height: 116, timeline: { period: 'months' as const } }
          : SLICER_SIZE),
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
      title={timeline ? 'Insert Timelines' : 'Insert Slicers'}
      disabled={timeline && !checked.length}
      close={close}
      action="OK"
      submit={submit}
      className="insert-slicers-dialog"
    >
      <div className="insert-slicer-fields" role="group" aria-label="Fields">
        {timeline && !fields.length && (
          <p>
            We can’t create a Timeline for this report because it doesn’t have a field formatted as
            Date.
          </p>
        )}
        {fields.map(({ name, field }) => (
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
