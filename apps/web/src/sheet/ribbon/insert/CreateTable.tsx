// Insert › Table: Excel's Create Table dialog. "Where is the data for your table?" (the
// selection, or the data around the active cell), and "My table has headers": without them, a
// header row is put above the data (its cells pushed down), named Column 1, Column 2…, as
// Excel does. The table takes Excel's default style, Medium 2.

import { type Op, type Range, type TableStyle, tableStyleCatalog } from '@usual-office/core/sheets';
import { useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { convertOps, freeTableName } from '../../table/tableModel.ts';
import { rangeToConvert } from '../../table/tableActions.ts';
import { openDialog, RibbonDialog } from '../controls.tsx';
import { parseReference } from './reference.ts';
import { addressOf } from '../../formula/tokens.ts';

/** Whether a range's first row looks like headers: all text, over something else. */
function looksLikeHeaders(editor: Editor, range: Range) {
  if (range.startRow === range.endRow) return false;
  // The first row's cells, read from the sheet's: a whole row has 16,384.
  const rows = editor.view.cells.filter(
    (cell) =>
      cell.row >= range.startRow &&
      cell.row <= range.endRow &&
      cell.col >= range.startCol &&
      cell.col <= range.endCol &&
      cell.value.type !== 'empty',
  );
  const first = rows.filter((cell) => cell.row === range.startRow);
  const next = rows.reduce(
    (row, cell) => (cell.row > range.startRow ? Math.min(row, cell.row) : row),
    Infinity,
  );
  return (
    first.length > 0 &&
    first.every((cell) => cell.value.type === 'text') &&
    rows.some((cell) => cell.row === next && cell.value.type !== 'text')
  );
}

export function openCreateTable(editor: Editor, style?: TableStyle) {
  const range = rangeToConvert(editor);
  openDialog((close) => (
    <CreateTable
      close={close}
      initial={range}
      headers={looksLikeHeaders(editor, range)}
      style={style}
    />
  ));
}

function CreateTable({
  close,
  initial,
  headers,
  style,
}: {
  close: () => void;
  initial: Range;
  headers: boolean;
  style: TableStyle | undefined;
}) {
  const editor = useEditor();
  const [reference, setReference] = useState(addressOf(initial, 'cell'));
  const [hasHeaders, setHasHeaders] = useState(headers);
  const [message, setMessage] = useState<string>();

  function submit() {
    const found = parseReference(editor, reference);
    if (found === undefined || found.sheet !== editor.sheet) {
      setMessage('The reference isn’t valid.');
      return;
    }
    const { sheet, view } = editor;
    const typed = found.range;
    const byPlace = new Map(view.cells.map((c) => [cellKey(c.row, c.col), c]));
    const ops: Op[] = [];
    let range = typed;
    // Without headers, a row is put above the data for them: the data is a row lower then.
    let shift = 0;
    if (!hasHeaders) {
      ops.push({
        type: 'insertCells',
        sheet,
        range: { ...typed, endRow: typed.startRow },
        shift: 'down',
      });
      range = { ...typed, endRow: typed.endRow + 1 };
      shift = 1;
    }
    const id = crypto.randomUUID();
    const medium2 = tableStyleCatalog().find((s) => s.family === 'medium' && s.index === 2);
    ops.push(
      ...convertOps(
        sheet,
        range,
        id,
        freeTableName(
          editor.sheets.flatMap((s) => editor.workbook.tables(s.id).map((t) => t.name)),
        ),
        (row, col) =>
          shift !== 0 && row === range.startRow
            ? undefined
            : byPlace.get(cellKey(row - shift, col)),
      ),
    );
    const appliedStyle = style ?? (medium2 && { preset: medium2, color: '#4472c4' });
    if (appliedStyle !== undefined)
      ops.push({ type: 'setTableStyle', table: id, style: appliedStyle });
    if (editor.apply(ops)) {
      close();
      editor.focusGrid();
    }
  }

  return (
    <RibbonDialog
      title={style ? 'Format As Table' : 'Create Table'}
      className={style ? 'x-format-as-table-dialog' : 'create-table-dialog'}
      close={close}
      action="OK"
      submit={submit}
    >
      {style ? (
        <p>The data for your table is in the following range: {reference}</p>
      ) : (
        <label className="create-table-reference">
          The data for your table is in the following range:
          <input
            aria-label="Where is the data for your table?"
            value={reference}
            spellCheck={false}
            onChange={(e) => {
              setReference(e.target.value);
              setMessage(undefined);
            }}
          />
        </label>
      )}
      <label className="insert-check">
        <input
          type="checkbox"
          checked={hasHeaders}
          onChange={(e) => setHasHeaders(e.target.checked)}
        />
        My table has headers
      </label>
      {message === undefined ? null : (
        <p className="ribbon-error" role="alert">
          {message}
        </p>
      )}
    </RibbonDialog>
  );
}
