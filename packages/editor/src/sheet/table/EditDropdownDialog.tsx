// Edit dropdown: a dropdown column's options, each with its chip's colour. Done sets them as
// one change.

import type { DropdownOption, TableView } from '@usual-office/core/sheets';
import { useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { chipColor, CHIP_COLORS, columnLabel, setTypeOps } from './tableModel.ts';
import { closeTablePopup } from './tableStore.ts';

type Row = { key: number; value: string; color: string };

/** Keys for the rows, which can be added and removed. */
// Shared by every editor on the page: it only makes each row's key unique.
let nextKey = 0;

function row(value: string, color: string | undefined, i: number): Row {
  return { key: nextKey++, value, color: color ?? chipColor(i) };
}

export function EditDropdownDialog({ table, column }: { table: TableView; column: number }) {
  const editor = useEditor();
  const dialog = useRef<HTMLDialogElement>(null);
  const type = table.columns[column]?.columnType;
  const initial: DropdownOption[] = type?.type === 'dropdown' ? type.options : [];
  const [rows, setRows] = useState<Row[]>(() =>
    initial.length > 0
      ? initial.map((o, i) => row(o.value, o.color, i))
      : [row('Option 1', undefined, 0), row('Option 2', undefined, 1)],
  );
  const [coloring, setColoring] = useState<number>();

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  const update = (key: number, change: Partial<Row>) =>
    setRows((all) => all.map((r) => (r.key === key ? { ...r, ...change } : r)));

  function done() {
    const options: DropdownOption[] = [];
    for (const r of rows) {
      const value = r.value.trim();
      if (value !== '' && !options.some((o) => o.value === value))
        options.push({ value, color: r.color });
    }
    dialog.current?.close();
    editor.apply(setTypeOps(editor.sheet, table, column, { type: 'dropdown', options }));
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog table-dialog"
      aria-label="Edit dropdown"
      onClose={() => {
        closeTablePopup(editor);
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
        <h2>{columnLabel(table, column)}</h2>
        <ul className="table-options">
          {rows.map((r, i) => (
            <li key={r.key}>
              <div className="table-option">
                <button
                  type="button"
                  className="table-option-color"
                  aria-label={`Color of option ${i + 1}`}
                  aria-expanded={coloring === r.key}
                  style={{ background: r.color }}
                  onClick={() => setColoring(coloring === r.key ? undefined : r.key)}
                />
                <input
                  aria-label={`Option ${i + 1}`}
                  value={r.value}
                  onChange={(e) => update(r.key, { value: e.currentTarget.value })}
                />
                <button
                  type="button"
                  className="table-option-remove"
                  aria-label={`Remove option ${i + 1}`}
                  onClick={() => setRows((all) => all.filter((o) => o.key !== r.key))}
                >
                  ×
                </button>
              </div>
              {coloring === r.key ? (
                <div
                  className="table-chip-colors"
                  role="radiogroup"
                  aria-label={`Colors of option ${i + 1}`}
                >
                  {CHIP_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={c === r.color}
                      aria-label={c}
                      className="table-color"
                      style={{ background: c }}
                      onClick={() => {
                        update(r.key, { color: c });
                        setColoring(undefined);
                      }}
                    />
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="table-add-option"
          onClick={() => setRows((all) => [...all, row('', undefined, all.length)])}
        >
          Add another item
        </button>
        <div className="sheet-dialog-buttons">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Done
          </button>
        </div>
      </form>
    </dialog>
  );
}
