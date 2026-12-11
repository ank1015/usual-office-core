// Excel's Remove Duplicates: the columns to compare (Select All, Unselect All, one checkbox
// each), My data has headers; then Excel's message, "N duplicate values found and removed; M
// unique values remain." Flash Fill (Ctrl+E) fills the active cell's column from the examples
// typed in it, as Excel's, with Excel's message when it finds no pattern.

import { type Op, type Range } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { sameRange } from '../../gridSelection.ts';
import { tableDataRange, withTotalRow } from '../../table/tableTotals.ts';
import { openMessage } from './message.tsx';
import { currentRegion, guessHeaders, lineName } from './region.ts';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import type { InScope } from '../../scope.ts';

export function openRemoveDuplicates(
  editor: Editor,
  range = currentRegion(editor),
  tableHeaders?: boolean,
) {
  openDialog(editor, (close) => (
    <RemoveDuplicatesDialog range={range} tableHeaders={tableHeaders} close={close} />
  ));
}

function RemoveDuplicatesDialog({
  range,
  tableHeaders,
  close,
}: {
  range: Range;
  tableHeaders?: boolean | undefined;
  close: () => void;
}) {
  const editor = useEditor();
  const columns = Array.from(
    { length: range.endCol - range.startCol + 1 },
    (_, i) => range.startCol + i,
  );
  const table = editor.workbook
    .tables(editor.sheet)
    .find((t) => sameRange(t.range, range) || sameRange(tableDataRange(t), range));
  if (table) range = tableDataRange(table);
  const [headers, setHeaders] = useState(
    () => tableHeaders ?? table?.hasHeader ?? guessHeaders(editor, range),
  );
  const [chosen, setChosen] = useState(() => new Set(columns));

  function remove() {
    const keys = columns.filter((col) => chosen.has(col));
    const found = editor.workbook.duplicateRows(editor.sheet, range, keys, headers).length;
    const rows = range.endRow - range.startRow + 1 - (headers ? 1 : 0);
    const operation: Op = {
      type: 'removeDuplicates',
      sheet: editor.sheet,
      range,
      columns: keys,
      hasHeader: headers,
    };
    if (found > 0) {
      const after = { ...range, endRow: range.endRow - found };
      const ops = table?.style.totalRow
        ? withTotalRow(editor, table, after, [operation])
        : [operation];
      const filter = editor.workbook.filter(editor.sheet);
      if (table && filter && sameRange(filter.range, range))
        ops.push({ type: 'setFilter', sheet: editor.sheet, range: after });
      if (!editor.apply(ops)) return;
    }
    close();
    openMessage(
      editor,
      'Remove Duplicates',
      found === 0
        ? 'No duplicate values found.'
        : `${found} duplicate values found and removed; ${rows - found} unique values remain.`,
    );
  }

  return (
    <RibbonDialog
      title="Remove Duplicates"
      close={close}
      action="Apply"
      submit={remove}
      disabled={chosen.size === 0}
      className="x-duplicates-dialog"
    >
      <p className="x-lead">
        To delete duplicate values, select one or more columns that contain duplicates.
      </p>
      <div className="x-duplicates-tools">
        <label className="x-check">
          <input
            type="checkbox"
            ref={(input) => {
              if (input) input.indeterminate = chosen.size > 0 && chosen.size < columns.length;
            }}
            checked={chosen.size === columns.length}
            onChange={(event) => setChosen(new Set(event.currentTarget.checked ? columns : []))}
          />
          Select all columns
        </label>
        <label className="x-check x-push-right">
          <input
            type="checkbox"
            checked={headers}
            disabled={tableHeaders !== undefined || table !== undefined}
            onChange={(e) => setHeaders(e.currentTarget.checked)}
          />
          My data has headers
        </label>
      </div>
      <fieldset className="x-duplicates-columns">
        <legend>Columns</legend>
        {columns.slice(0, 500).map((col) => (
          <label key={col} className="x-check">
            <input
              type="checkbox"
              checked={chosen.has(col)}
              onChange={(e) => {
                const next = new Set(chosen);
                if (e.currentTarget.checked) next.add(col);
                else next.delete(col);
                setChosen(next);
              }}
            />
            {lineName(editor, range, 'rows', col, headers)}
          </label>
        ))}
      </fieldset>
    </RibbonDialog>
  );
}

const fail = (scope: InScope) =>
  openMessage(
    scope,
    'Flash Fill',
    "We looked at all the data next to your selection and didn't see a pattern for filling in values for you. To use Flash Fill, enter a couple of examples of the output you'd like to see, keep the active cell in the column you want filled in, and click the Flash Fill button again.",
  );

/** Flash Fill: the active cell's column, from the examples in it and the columns left of it. */
export function flashFill(editor: Editor) {
  const region = currentRegion(editor);
  const output = editor.selection.active.col;
  const from = Math.max(region.startCol, output - 6);
  const source = { ...region, startCol: from, endCol: output - 1 };
  if (output <= region.startCol || source.endCol < source.startCol) return fail(editor);
  let writes;
  try {
    writes = editor.workbook.flashFillPreview(editor.sheet, source, output);
  } catch {
    return fail(editor);
  }
  if (writes.length === 0) return fail(editor);
  editor.apply({ type: 'flashFill', sheet: editor.sheet, source, outputColumn: output });
  editor.focusGrid();
}
