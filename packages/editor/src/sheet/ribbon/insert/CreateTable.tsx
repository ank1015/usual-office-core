// Insert › Table: Excel’s Create Table dialog shows the range (the
// selection, or the data around the active cell), and "My table has headers": without them, a
// header row is put above the data (its cells pushed down), named Column 1, Column 2…, as
// Excel does. The table takes Excel's default style, Medium 2.

import { type Op, type Range, type TableStyle, tableStyleCatalog } from '@usual-office/core/sheets';
import { useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { convertOps, freeTableName } from '../../table/tableModel.ts';
import { rangeToConvert } from '../../table/tableActions.ts';
import { addressOf } from '../../formula/tokens.ts';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';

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
  openDialog(editor, (close) => (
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
  const reference = addressOf(initial, 'cell');
  const [hasHeaders, setHasHeaders] = useState(headers);

  function submit() {
    const { sheet, view } = editor;
    const typed = initial;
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
      <p>
        The data for your table is in the following range: <strong>{reference}</strong>
      </p>
      <label className="insert-check">
        <input
          type="checkbox"
          checked={hasHeaders}
          onChange={(e) => setHasHeaders(e.target.checked)}
        />
        My table has headers
      </label>
    </RibbonDialog>
  );
}
