import { useState } from 'react';
import { openDialog, RibbonDialog, RibbonField } from '../../editor/ribbon/controls.tsx';
import { useEditor } from '../../editor/editor.tsx';
import { docView } from '../docState.ts';
import { textOf } from '../model.ts';
import { runTable } from './actions.ts';
import { canMerge, deleteBand, splitCells, tableSelection, updateTable } from './commands.ts';

export function currentTable() {
  const { index, selection } = docView();
  return index && selection && tableSelection(index, selection);
}
type Selected = NonNullable<ReturnType<typeof currentTable>>;
export function showTableDialog(
  kind: 'Delete Cells' | 'Split Cells' | 'Table Properties' | 'Alt Text' | 'Cell Margins' | 'Sort',
) {
  const selected = currentTable();
  if (!selected) return;
  openDialog((close) =>
    kind === 'Delete Cells' ? (
      <DeleteCells close={close} />
    ) : kind === 'Split Cells' ? (
      <Split selected={selected} close={close} />
    ) : kind === 'Sort' ? (
      <Sort selected={selected} close={close} />
    ) : (
      <Properties selected={selected} kind={kind} close={close} />
    ),
  );
}
function Split({ selected, close }: { selected: Selected; close: () => void }) {
  const width = selected.bounds.right - selected.bounds.left,
    height = selected.bounds.bottom - selected.bounds.top;
  const single = width === 1 && height === 1;
  const [cols, setCols] = useState(single ? 2 : width);
  const [rows, setRows] = useState(single ? 2 : height);
  const [merge, setMerge] = useState(canMerge(selected));
  const { focusEditor } = useEditor();
  return (
    <RibbonDialog
      title="Split Cells"
      action="OK"
      close={close}
      disabled={
        !Number.isInteger(cols) ||
        cols < 1 ||
        cols > 63 ||
        !Number.isInteger(rows) ||
        rows < 1 ||
        rows > 100
      }
      submit={() => {
        close();
        runTable(splitCells(cols, rows, merge));
        focusEditor();
      }}
    >
      <RibbonField label="Number of columns">
        <input
          type="number"
          min={1}
          max={63}
          value={cols || ''}
          onChange={(e) => setCols(Number(e.target.value))}
        />
      </RibbonField>
      <RibbonField label="Number of rows">
        <input
          type="number"
          min={1}
          max={100}
          value={rows || ''}
          onChange={(e) => setRows(Number(e.target.value))}
        />
      </RibbonField>
      <label>
        <input
          type="checkbox"
          checked={merge}
          disabled={!canMerge(selected)}
          onChange={(e) => setMerge(e.target.checked)}
        />{' '}
        Merge cells before split
      </label>
    </RibbonDialog>
  );
}
function Sort({ selected, close }: { selected: Selected; close: () => void }) {
  const [column, setColumn] = useState(selected.last.col);
  const [descending, setDescending] = useState(false);
  const [numeric, setNumeric] = useState(false);
  const [header, setHeader] = useState(!!selected.grid.table.rows[0]?.header);
  const { focusEditor } = useEditor();
  return (
    <RibbonDialog
      title="Sort"
      action="OK"
      close={close}
      submit={() => {
        close();
        runTable(
          updateTable((table, { grid }) => {
            const first = Number(header);
            const values = new Map(
              table.rows.map((r, i) => [
                r.id,
                grid.at(i, column)?.cell.paragraphs.map(textOf).join(' ') ?? '',
              ]),
            );
            const rows = table.rows.slice(first).toSorted((a, b) => {
              const x = values.get(a.id) ?? '',
                y = values.get(b.id) ?? '';
              return (descending ? -1 : 1) * (numeric ? Number(x) - Number(y) : x.localeCompare(y));
            });
            return { ...table, rows: [...table.rows.slice(0, first), ...rows] };
          }),
        );
        focusEditor();
      }}
    >
      <RibbonField label="Sort by">
        <select value={column} onChange={(e) => setColumn(Number(e.target.value))}>
          {selected.grid.table.columns.map((_, i) => (
            <option value={i} key={i}>
              Column {i + 1}
            </option>
          ))}
        </select>
      </RibbonField>
      <RibbonField label="Type">
        <select
          value={numeric ? 'Number' : 'Text'}
          onChange={(e) => setNumeric(e.target.value === 'Number')}
        >
          <option>Text</option>
          <option>Number</option>
        </select>
      </RibbonField>
      <RibbonField label="Order">
        <select
          value={descending ? 'Descending' : 'Ascending'}
          onChange={(e) => setDescending(e.target.value === 'Descending')}
        >
          <option>Ascending</option>
          <option>Descending</option>
        </select>
      </RibbonField>
      <label>
        <input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} />{' '}
        Header row
      </label>
    </RibbonDialog>
  );
}
function Properties({
  kind,
  selected,
  close,
}: {
  kind: 'Table Properties' | 'Alt Text' | 'Cell Margins';
  selected: Selected;
  close: () => void;
}) {
  const { table } = selected.grid;
  const [title, setTitle] = useState(table.title ?? ''),
    [description, setDescription] = useState(table.description ?? '');
  const [align, setAlign] = useState(table.align ?? 'left');
  const [margins, setMargins] = useState(
    table.margins ?? { top: 0, bottom: 0, left: 5.4, right: 5.4 },
  );
  const { focusEditor } = useEditor();
  return (
    <RibbonDialog
      title={kind}
      action="OK"
      close={close}
      submit={() => {
        close();
        runTable(
          updateTable((t) => ({
            ...t,
            ...(kind !== 'Alt Text' && { margins }),
            ...(kind !== 'Cell Margins' && { title, description }),
            ...(kind === 'Table Properties' && { align }),
          })),
        );
        focusEditor();
      }}
    >
      {kind === 'Table Properties' && (
        <RibbonField label="Table alignment">
          <select value={align} onChange={(e) => setAlign(e.target.value as typeof align)}>
            {(['left', 'center', 'right'] as const).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </RibbonField>
      )}
      {kind !== 'Alt Text' &&
        (['top', 'bottom', 'left', 'right'] as const).map((side) => (
          <RibbonField
            key={side}
            label={side.charAt(0).toUpperCase() + side.slice(1) + ' margin (pt)'}
          >
            <input
              type="number"
              min="0"
              max="144"
              step="0.1"
              value={margins[side]}
              onChange={(e) => setMargins({ ...margins, [side]: Number(e.target.value) })}
            />
          </RibbonField>
        ))}
      {kind !== 'Cell Margins' && (
        <>
          <RibbonField label="Title">
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </RibbonField>
          <RibbonField label="Description">
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
          </RibbonField>
        </>
      )}
    </RibbonDialog>
  );
}

function DeleteCells({ close }: { close: () => void }) {
  const [what, setWhat] = useState<'Columns' | 'Rows'>('Columns');
  const { focusEditor } = useEditor();
  return (
    <RibbonDialog
      title="Delete Cells"
      action="OK"
      close={close}
      submit={() => {
        close();
        runTable(deleteBand(what));
        focusEditor();
      }}
    >
      {(['Columns', 'Rows'] as const).map((option) => (
        <label key={option}>
          <input
            type="radio"
            name="delete-cells"
            checked={what === option}
            onChange={() => setWhat(option)}
          />{' '}
          Delete {option}
        </label>
      ))}
    </RibbonDialog>
  );
}
