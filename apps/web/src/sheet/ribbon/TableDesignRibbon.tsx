import { type TableStyle, type TableView, tableStyleCatalog } from '@usual-office/core/sheets';
import { useState } from 'react';
import { useEditor } from '../editor.tsx';
import { sameRange } from '../gridSelection.ts';
import { useSheetTables } from '../table/tableActions.ts';
import { formatTableEntries, TableTile } from '../table/TableGallery.tsx';
import { tableAt } from '../table/tableModel.ts';
import { presetColor, presetName } from '../table/tableStyles.ts';
import { tableDataRange, totalRowOps } from '../table/tableTotals.ts';
import {
  Button,
  Group,
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonCheckbox,
  RibbonTab,
} from './controls.tsx';
import { openRemoveDuplicates } from './data/duplicates.tsx';
import { openInsertSlicers } from './insert/InsertSlicers.tsx';
import { AltTextDialog, ResizeTableDialog } from '../table/TableDesignDialogs.tsx';

function NameBox({ table }: { table: TableView }) {
  const editor = useEditor();
  const [name, setName] = useState(table.name);
  return (
    <label className="table-design-name">
      Table Name
      <input
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
        onBlur={() => {
          const next = name.trim();
          if (
            next !== table.name &&
            !editor.apply({ type: 'renameTable', table: table.id, name: next })
          )
            setName(table.name);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.currentTarget.value = table.name;
            setName(table.name);
            e.preventDefault();
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            editor.focusGrid();
          }
        }}
      />
    </label>
  );
}

const OPTIONS = [
  ['showRowStripes', 'Banded Rows', true],
  ['showFirstColumn', 'First Column', false],
  ['showLastColumn', 'Last Column', false],
  ['showColumnStripes', 'Banded Columns', false],
  ['filterButton', 'Filter Button', true],
] as const;

export function TableDesignRibbon() {
  const editor = useEditor();
  const { row, col } = editor.selection.active;
  const table = tableAt(useSheetTables(), row, col);
  if (!table) return null;
  const applyStyle = (patch: Partial<TableStyle>) =>
    editor.apply({ type: 'setTableStyle', table: table.id, style: { ...table.style, ...patch } });
  const clear = () => {
    const style = { ...table.style, cleared: true };
    delete style.preset;
    delete style.color;
    editor.apply({ type: 'setTableStyle', table: table.id, style });
  };
  const convert = () =>
    openDialog((close) => (
      <RibbonDialog
        title="Convert to Range"
        close={close}
        action="OK"
        submit={() => {
          const filter = editor.workbook.filter(editor.sheet);
          const remove = { type: 'removeTable', table: table.id } as const;
          if (
            editor.apply(
              filter && sameRange(filter.range, tableDataRange(table))
                ? [{ type: 'setFilter', sheet: editor.sheet, range: null }, remove]
                : remove,
            )
          )
            close();
        }}
      >
        <p>Convert the table to a normal range?</p>
      </RibbonDialog>
    ));
  return (
    <RibbonTab label="Table Design tools">
      <Group name="Properties">
        <NameBox key={table.id + ':' + table.name} table={table} />
        <Button
          label="Alt Text"
          icon="insert:pictures"
          onClick={() => openDialog((close) => <AltTextDialog table={table} close={close} />)}
        />
        <Button
          label="Resize Table"
          icon="data:pick-range"
          text
          onClick={() => openDialog((close) => <ResizeTableDialog table={table} close={close} />)}
        />
      </Group>
      <Group name="Insert Slicer">
        <Button
          label="Insert Slicer"
          icon="insert:slicer"
          onClick={() => openInsertSlicers(editor)}
        />
      </Group>
      <Group name="Tools">
        <Button
          label="Remove Duplicates"
          icon="data:remove-duplicates"
          onClick={() => openRemoveDuplicates(editor, tableDataRange(table), table.hasHeader)}
        />
        <Button label="Convert to Range" icon="insert:table" text onClick={convert} />
      </Group>
      <Group name="External Table Data">
        <Button label="Refresh All" icon="data:refresh-all" disabled />
      </Group>
      <Group name="Table Style Options">
        <div className="table-design-options">
          <RibbonCheckbox
            label="Header Row"
            checked={table.hasHeader}
            toggle={() =>
              editor.apply({ type: 'setTableHeader', table: table.id, hasHeader: !table.hasHeader })
            }
          />
          <RibbonCheckbox
            label="Total Row"
            checked={table.style.totalRow ?? false}
            toggle={() => editor.apply(totalRowOps(editor, table))}
          />
          {OPTIONS.map(([field, label, defaultValue]) => {
            const checked = table.style[field] ?? defaultValue;
            return (
              <RibbonCheckbox
                key={field}
                label={label}
                checked={checked}
                toggle={() => applyStyle({ [field]: !checked })}
              />
            );
          })}
        </div>
      </Group>
      <Group name="Table Styles">
        <div className="table-design-strip">
          {tableStyleCatalog()
            .filter((p) => p.family === 'medium' && p.index <= 7)
            .map((p) => (
              <button
                type="button"
                key={p.index}
                aria-label={'Table Style ' + presetName(p)}
                data-tip={'Table Style ' + presetName(p)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => applyStyle({ preset: p, color: presetColor(p), cleared: false })}
              >
                <TableTile
                  preset={p}
                  selected={
                    !table.style.cleared &&
                    table.style.preset?.family === p.family &&
                    table.style.preset?.index === p.index
                  }
                />
              </button>
            ))}
        </div>
        <MenuButton
          label="Table Styles"
          menuClassName="table-design-gallery"
          menu={() => [
            ...formatTableEntries(editor, clear),
            { type: 'divider' },
            { label: 'Clear', icon: 'clear-formats', run: clear },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}
