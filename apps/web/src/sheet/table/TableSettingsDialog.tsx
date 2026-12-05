// Table settings, from the table's menu: its name, range, colour, and whether it has a header.
// Done applies what changed as one change.

import { type Op, toA1, type TableView } from '@usual-office/core/sheets';
import { useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { parseSelection } from '../gridSelection.ts';
import { TABLE_COLORS, tableColor } from './tableModel.ts';
import { resizeTableOps } from './tableTotals.ts';
import { closeTablePopup } from './tableStore.ts';

function rangeText(table: TableView) {
  const { startRow, startCol, endRow, endCol } = table.range;
  return `${toA1(startRow, startCol)}:${toA1(endRow, endCol)}`;
}

export function TableSettingsDialog({ table }: { table: TableView }) {
  const editor = useEditor();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(table.name);
  const [range, setRange] = useState(rangeText(table));
  const [color, setColor] = useState(tableColor(table));
  const [header, setHeader] = useState(table.hasHeader);
  const { rowCount, columnCount } = editor.view.layout;
  const parsed = parseSelection(range, rowCount, columnCount);

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  function done() {
    if (parsed === undefined) return;
    const ops: Op[] = [];
    if (table.hasHeader !== header)
      ops.push({ type: 'setTableHeader', table: table.id, hasHeader: header });
    let updated = { ...table, hasHeader: header };
    if (color !== tableColor(table)) {
      const style = { ...table.style, color, cleared: false };
      delete style.preset;
      updated = { ...updated, style };
      ops.push({ type: 'setTableStyle', table: table.id, style });
    }
    if (range.trim().toUpperCase() !== rangeText(table))
      ops.push(...resizeTableOps(editor, updated, parsed));
    if (name.trim() !== table.name)
      ops.push({ type: 'renameTable', table: table.id, name: name.trim() });
    dialog.current?.close();
    editor.apply(ops);
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog table-dialog"
      aria-label="Table settings"
      onClose={() => {
        closeTablePopup();
        editor.focusGrid();
      }}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          done();
        }}
      >
        <h2>Table settings</h2>
        <label className="table-field">
          <span>Table name</span>
          <input value={name} onChange={(e) => setName(e.currentTarget.value)} />
        </label>
        <label className="table-field">
          <span>Table range</span>
          <input
            value={range}
            aria-invalid={parsed === undefined}
            onChange={(e) => setRange(e.currentTarget.value)}
          />
        </label>
        <div className="table-field">
          <span id="table-color-label">Table color</span>
          <div className="table-colors" role="radiogroup" aria-labelledby="table-color-label">
            {TABLE_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={c === color}
                aria-label={c}
                className="table-color"
                style={{ background: c }}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        <label className="sheet-dialog-choice">
          <input
            type="checkbox"
            checked={header}
            onChange={(e) => setHeader(e.currentTarget.checked)}
          />
          Header row
        </label>
        <div className="sheet-dialog-buttons">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={parsed === undefined}>
            Done
          </button>
        </div>
      </form>
    </dialog>
  );
}
