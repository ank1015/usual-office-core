// Excel's Remove Duplicates: the columns to compare (Select All, Unselect All, one checkbox
// each), My data has headers; then Excel's message, "N duplicate values found and removed; M
// unique values remain." Flash Fill (Ctrl+E) fills the active cell's column from the examples
// typed in it, as Excel's, with Excel's message when it finds no pattern.

import { type Range } from '@usual-office/core/sheets';
import { useState } from 'react';

import { type Editor, useEditor } from '../../editor.tsx';
import { openDialog, RibbonDialog } from '../controls.tsx';
import { openMessage } from './message.tsx';
import { currentRegion, guessHeaders, lineName } from './region.ts';

export function openRemoveDuplicates(
  editor: Editor,
  range = currentRegion(editor),
  tableHeaders?: boolean,
) {
  openDialog((close) => (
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
    .find(
      (t) =>
        t.range.startRow === range.startRow &&
        t.range.endRow === range.endRow &&
        t.range.startCol === range.startCol &&
        t.range.endCol === range.endCol,
    );
  const [headers, setHeaders] = useState(
    () => tableHeaders ?? table?.hasHeader ?? guessHeaders(editor, range),
  );
  const [chosen, setChosen] = useState(() => new Set(columns));

  function remove() {
    const keys = columns.filter((col) => chosen.has(col));
    const found = editor.workbook.duplicateRows(editor.sheet, range, keys, headers).length;
    const rows = range.endRow - range.startRow + 1 - (headers ? 1 : 0);
    const applied = editor.apply({
      type: 'removeDuplicates',
      sheet: editor.sheet,
      range,
      columns: keys,
      hasHeader: headers,
    });
    if (!applied) return;
    close();
    openMessage(
      'Remove Duplicates',
      found === 0
        ? 'No duplicate values found.'
        : `${found} duplicate ${found === 1 ? 'value' : 'values'} found and removed; ${rows - found} unique ${rows - found === 1 ? 'value remains' : 'values remain'}.`,
    );
  }

  return (
    <RibbonDialog
      title="Remove Duplicates"
      close={close}
      action="OK"
      submit={remove}
      disabled={chosen.size === 0}
      className="x-duplicates-dialog"
    >
      <p className="x-lead">
        To delete duplicate values, select one or more columns that contain duplicates.
      </p>
      <div className="x-duplicates-tools">
        <button type="button" className="x-tool" onClick={() => setChosen(new Set(columns))}>
          Select All
        </button>
        <button type="button" className="x-tool" onClick={() => setChosen(new Set())}>
          Unselect All
        </button>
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

const fail = () =>
  openMessage(
    'Flash Fill',
    "We looked at all the data next to your selection and didn't see a pattern for filling in values for you. To use Flash Fill, enter a couple of examples of the output you'd like to see, keep the active cell in the column you want filled in, and click the Flash Fill button again.",
  );

/** Flash Fill: the active cell's column, from the examples in it and the columns left of it. */
export function flashFill(editor: Editor) {
  const region = currentRegion(editor);
  const output = editor.selection.active.col;
  const from = Math.max(region.startCol, output - 6);
  const source = { ...region, startCol: from, endCol: output - 1 };
  if (output <= region.startCol || source.endCol < source.startCol) return fail();
  let writes;
  try {
    writes = editor.workbook.flashFillPreview(editor.sheet, source, output);
  } catch {
    return fail();
  }
  if (writes.length === 0) return fail();
  editor.apply({ type: 'flashFill', sheet: editor.sheet, source, outputColumn: output });
  editor.focusGrid();
}
