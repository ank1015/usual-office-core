// Insert › Table: Excel's Create Table dialog. "Where is the data for your table?" (the
// selection, or the data around the active cell), and "My table has headers": without them, a
// header row is put above the data (its cells pushed down), named Column 1, Column 2…, as
// Excel does. The table takes Excel's default style, Medium 2.

import { type Op, type Range, type TableStyle, tableStyleCatalog } from '@usual-office/core/sheets';
import { useState } from 'react';

import { cellKey, type Editor, useEditor } from '../../editor.tsx';
import { convertOps, freeTableName } from '../../table/tableModel.ts';
import { rangeToConvert } from '../../table/tableActions.ts';
import { openDialog, RibbonDialog, RibbonField } from '../controls.tsx';
import { absolute, parseReference } from './reference.ts';

/** Whether a range's first row looks like headers: all text, over something else. */
function looksLikeHeaders(editor: Editor, range: Range) {
  if (range.startRow === range.endRow) return false;
  // The first row's cells, read from the sheet's: a whole row has 16,384.
  let text = 0;
  for (const cell of editor.view.cells) {
    if (cell.row !== range.startRow || cell.col < range.startCol || cell.col > range.endCol)
      continue;
    if (cell.value.type === 'empty') continue;
    if (cell.value.type !== 'text') return false;
    text++;
  }
  return text > 0;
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
  const [reference, setReference] = useState(`=${absolute(initial)}`);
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
        (row, col) => view.formats.at(row - shift, col),
        (view.used?.row ?? -1) + shift,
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
      close={close}
      action="OK"
      className={style ? 'x-format-as-table-dialog' : undefined}
      submit={submit}
    >
      {style ? (
        <p>The data for your table is in the following range: {reference.replace(/[=$]/g, '')}</p>
      ) : (
        <RibbonField label="Where is the data for your table?">
          <input
            value={reference}
            spellCheck={false}
            onChange={(e) => {
              setReference(e.target.value);
              setMessage(undefined);
            }}
          />
        </RibbonField>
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
