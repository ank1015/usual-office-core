import { useState } from 'react';
import { useEditorFocus } from '../../editor/editorFocus.ts';
import {
  Group,
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonField,
} from '../../editor/ribbon/controls.tsx';
import { useDocView } from '../docState.ts';
import { runTable } from '../table/actions.ts';
import { insertTable } from '../table/commands.ts';

const sizeName = (columns: number, rows: number) => `${columns} x ${rows} Table`;
function TablePicker({ pick }: { pick: (cols: number, rows: number) => void }) {
  const [[cols, rows], setSize] = useState([0, 0] as [number, number]);
  return (
    <div className="doc-table-picker">
      <div className="doc-table-size" aria-live="polite">
        {cols ? sizeName(cols, rows) : 'Insert Table'}
      </div>
      <div
        role="grid"
        aria-label="Insert Table"
        onKeyDown={(event) => {
          const step: Record<string, [number, number]> = {
            ArrowLeft: [-1, 0],
            ArrowRight: [1, 0],
            ArrowUp: [0, -1],
            ArrowDown: [0, 1],
          };
          const delta = step[event.key];
          if (!delta) return;
          if (event.key === 'ArrowDown' && rows === 8) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget
              .closest('[role="menu"]')
              ?.querySelector<HTMLElement>('[role="menuitem"]')
              ?.focus();
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          const c = Math.max(1, Math.min(10, cols + delta[0])),
            r = Math.max(1, Math.min(8, rows + delta[1]));
          const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button');
          buttons[(r - 1) * 10 + c - 1]?.focus();
        }}
      >
        {Array.from({ length: 8 }, (_, r) => (
          <div role="row" key={r}>
            {Array.from({ length: 10 }, (_column, c) => (
              <button
                key={c}
                type="button"
                role="gridcell"
                data-focusable={(r === 0 && c === 0) || undefined}
                aria-label={sizeName(c + 1, r + 1)}
                tabIndex={
                  (cols === 0 ? c === 0 && r === 0 : c + 1 === cols && r + 1 === rows) ? 0 : -1
                }
                aria-selected={c < cols && r < rows}
                onPointerDown={(e) => e.preventDefault()}
                onPointerEnter={() => setSize([c + 1, r + 1])}
                // A menu opened with the mouse puts the keyboard on the first cell, but shows no
                // size, as Word's: only the keyboard's moves (or the pointer) pick one.
                onFocus={(e) => {
                  if (e.currentTarget.matches(':focus-visible')) setSize([c + 1, r + 1]);
                }}
                onClick={() => pick(c + 1, r + 1)}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TableDialog({ close }: { close: () => void }) {
  const [columns, setColumns] = useState('5');
  const [rows, setRows] = useState('2');
  const focusEditor = useEditorFocus();
  return (
    <RibbonDialog
      title="Insert Table"
      action="OK"
      close={close}
      disabled={![columns, rows].every((n) => Number.isSafeInteger(Number(n)) && Number(n) > 0)}
      submit={() => {
        close();
        runTable(insertTable(Number(columns), Number(rows)));
        focusEditor();
      }}
    >
      <RibbonField label="Number of columns">
        <input
          type="number"
          required
          min="1"
          max="63"
          value={columns}
          onChange={(e) => setColumns(e.target.value)}
        />
      </RibbonField>
      <RibbonField label="Number of rows">
        <input
          type="number"
          required
          min="1"
          max="32767"
          value={rows}
          onChange={(e) => setRows(e.target.value)}
        />
      </RibbonField>
    </RibbonDialog>
  );
}

export function TablesGroup() {
  const disabled = useDocView(
    ({ index, selection }) =>
      !selection ||
      (!index?.cells.has(selection.focus.paragraph) &&
        !index?.doc.blocks.some(
          (b) => b.id === selection.focus.paragraph && b.kind === 'paragraph',
        )),
  );
  const focusEditor = useEditorFocus();
  return (
    <Group name="Tables">
      <MenuButton
        label="Table"
        menuLabel="Insert Table"
        text
        icon="insert:table"
        disabled={disabled}
        menu={() => [
          {
            type: 'custom',
            label: 'Insert Table',
            render: (close) => (
              <TablePicker
                pick={(cols, rows) => {
                  close();
                  runTable(insertTable(cols, rows));
                  focusEditor();
                }}
              />
            ),
          },
          { type: 'divider' },
          {
            label: 'Choose row and column',
            icon: 'insert:table',
            run: () => openDialog((close) => <TableDialog close={close} />),
          },
        ]}
      />
    </Group>
  );
}
