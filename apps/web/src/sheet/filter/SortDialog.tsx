// Advanced range sorting options, as Sheets': whether the range's first row is a header, and the
// columns to sort by, each A to Z or Z to A, later ones deciding between rows the earlier find
// equal.

import { type Range, type SortKey, toA1 } from '@usual-office/core/sheets';
import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';

import { useEditor } from '../editor.tsx';
import { closeFilterPopup, columnName } from './sheetFilter.ts';
import { Select } from '../ribbon/Select.tsx';

export function SortDialog({ range }: { range: Range }) {
  const editor = useEditor();
  const dialog = useRef<HTMLDialogElement>(null);
  const [hasHeader, setHasHeader] = useState(false);
  const [keys, setKeys] = useState<SortKey[]>([{ column: range.startCol, ascending: true }]);

  useLayoutEffect(() => dialog.current?.showModal(), []);

  const columns = Array.from(
    { length: range.endCol - range.startCol + 1 },
    (_, i) => range.startCol + i,
  );
  const header = new Map(
    editor.view.cells
      .filter((c) => c.row === range.startRow && c.col >= range.startCol && c.col <= range.endCol)
      .map((c) => [c.col, c.display]),
  );
  const nameOf = (col: number) =>
    (hasHeader ? header.get(col) : undefined) || `Column ${columnName(col)}`;
  const from = toA1(range.startRow, range.startCol);
  const to = toA1(range.endRow, range.endCol);

  function update(i: number, key: Partial<SortKey>) {
    setKeys(keys.map((k, j) => (j === i ? { ...k, ...key } : k)));
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    dialog.current?.close();
    editor.apply({ type: 'sortRange', sheet: editor.sheet, range, keys, hasHeader });
  }

  return (
    <dialog
      ref={dialog}
      className="sheet-dialog sort-dialog"
      aria-label={`Sort range from ${from} to ${to}`}
      onClose={() => {
        closeFilterPopup();
        editor.focusGrid();
      }}
    >
      <form onSubmit={submit}>
        <h2>{`Sort range from ${from} to ${to}`}</h2>
        <label className="sheet-dialog-choice">
          <input
            type="checkbox"
            checked={hasHeader}
            onChange={(e) => setHasHeader(e.currentTarget.checked)}
          />
          Data has header row
        </label>
        <div className="sort-keys">
          {keys.map((key, i) => (
            <div key={i} className="sort-key">
              <span className="sort-key-label">{i === 0 ? 'Sort by' : 'then by'}</span>
              <Select
                aria-label={i === 0 ? 'Sort by' : `Then by ${i}`}
                value={key.column}
                onChange={(e) => update(i, { column: Number(e.currentTarget.value) })}
              >
                {columns.map((col) => (
                  <option key={col} value={col}>
                    {nameOf(col)}
                  </option>
                ))}
              </Select>
              <label>
                <input
                  type="radio"
                  name={`sort-${i}`}
                  checked={key.ascending}
                  onChange={() => update(i, { ascending: true })}
                />
                A → Z
              </label>
              <label>
                <input
                  type="radio"
                  name={`sort-${i}`}
                  checked={!key.ascending}
                  onChange={() => update(i, { ascending: false })}
                />
                Z → A
              </label>
              {i === 0 ? (
                <span className="sort-remove" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className="sort-remove"
                  aria-label="Remove sort column"
                  onClick={() => setKeys(keys.filter((_, j) => j !== i))}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="sort-add"
          onClick={() => {
            const unused = columns.find((c) => !keys.some((k) => k.column === c));
            setKeys([...keys, { column: unused ?? range.startCol, ascending: true }]);
          }}
        >
          Add another sort column
        </button>
        <div className="sheet-dialog-buttons">
          <button type="button" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Sort
          </button>
        </div>
      </form>
    </dialog>
  );
}
