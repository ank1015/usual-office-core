import { type TableView, toA1 } from '@usual-office/core/sheets';
import { useState } from 'react';
import { useEditor } from '../editor.tsx';
import { sameRange } from '../gridSelection.ts';
import { Icon, RibbonField } from '../../editor/ribbon/controls.tsx';
import { parseReference } from '../ribbon/insert/reference.ts';
import { overlaps } from './tableModel.ts';
import { resizeTableOps, tableDataRange } from './tableTotals.ts';
import { RibbonDialog } from '../ribbon/RibbonDialog.tsx';

type Props = { table: TableView; close: () => void };

export function AltTextDialog({ table, close }: Props) {
  const editor = useEditor();
  const [title, setTitle] = useState(table.style.altTitle ?? '');
  const [description, setDescription] = useState(table.style.altText ?? '');
  return (
    <RibbonDialog
      title="Alt Text"
      action="OK"
      close={close}
      submit={() => {
        if (
          editor.apply({
            type: 'setTableStyle',
            table: table.id,
            style: { ...table.style, altTitle: title, altText: description },
          })
        )
          close();
      }}
    >
      <RibbonField label="Title">
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </RibbonField>
      <RibbonField label="Description">
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
      </RibbonField>
    </RibbonDialog>
  );
}

function address(r: TableView['range']) {
  return toA1(r.startRow, r.startCol) + ':' + toA1(r.endRow, r.endCol);
}

export function ResizeTableDialog({ table, close }: Props) {
  const editor = useEditor();
  const [reference, setReference] = useState(address(table.range));
  const [picking, pick] = useState(false);
  const parsed = parseReference(editor, reference);
  const range = parsed?.sheet === editor.sheet ? parsed.range : undefined;
  const valid =
    range &&
    range.startRow === table.range.startRow &&
    overlaps(range, table.range) &&
    range.endRow >=
      range.startRow +
        Number(table.style.totalRow === true) +
        Number(table.hasHeader && table.style.totalRow === true);
  if (picking)
    return (
      <div role="dialog" aria-label="Pick table range" className="x-range-picker">
        <span className="x-range-picker-title">Resize Table</span>
        <span>{address(editor.selection.last)}</span>
        <button
          type="button"
          aria-label="Return to the dialog"
          onClick={() => {
            setReference(address(editor.selection.last));
            pick(false);
          }}
        >
          <Icon icon="data:pick-range" />
        </button>
      </div>
    );
  return (
    <RibbonDialog
      className="table-resize-dialog"
      title="Resize Table"
      action="OK"
      close={close}
      disabled={!valid}
      submit={() => {
        if (!range || !valid) return;
        if (sameRange(range, table.range)) {
          close();
          return;
        }
        const ops = resizeTableOps(editor, table, range);
        const filter = editor.workbook.filter(editor.sheet);
        if (filter && sameRange(filter.range, tableDataRange(table)))
          ops.push({
            type: 'setFilter',
            sheet: editor.sheet,
            range: tableDataRange({ ...table, range }),
          });
        if (editor.apply(ops)) close();
      }}
    >
      <RibbonField label="Select the new data range for your table:">
        <span className="table-design-reference">
          <input
            value={reference}
            aria-invalid={!valid}
            onChange={(e) => setReference(e.target.value)}
          />
          <button type="button" aria-label="Select range" onClick={() => pick(true)}>
            <Icon icon="data:pick-range" />
          </button>
        </span>
      </RibbonField>
      <p>
        Note: The headers must remain in the same row, and the resulting table range must overlap
        the original table range.
      </p>
    </RibbonDialog>
  );
}
