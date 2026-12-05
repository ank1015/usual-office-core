import type { DocTableStyle } from '@usual-office/core';
import { useMemo, useState } from 'react';
import { useEditor } from '../../sheet/editor.tsx';
import {
  Button,
  Group,
  MenuButton,
  openDialog,
  RibbonDialog,
  RibbonTab,
} from '../../sheet/ribbon/controls.tsx';
import { colorEntries } from '../../sheet/ribbon/home/colors.tsx';
import { goToRange } from '../../sheet/links/links.ts';
import { cellSource } from '../insert/cellValues.ts';
import { setDocView, useDocView } from '../docState.ts';
import { runTable } from './actions.ts';
import {
  canMerge,
  cellCaret,
  cellSettings,
  deleteBand,
  insertBand,
  mergeCells,
  repeatHeaders,
  splitCells,
  tableSelection,
  tableStyle,
} from './commands.ts';
import { borders, setBorders } from './borders.ts';

function useTable() {
  const { selection, index } = useDocView();
  return selection && index && tableSelection(index, selection);
}

function Tile({ look }: { look: DocTableStyle }) {
  return (
    <span className="doc-table-tile" aria-hidden="true">
      {Array.from({ length: 16 }, (_, i) => {
        const row = Math.floor(i / 4);
        return (
          <i
            key={i}
            style={{
              background: row === 0 ? look.headerFill : row % 2 === 1 ? look.bandFill : undefined,
              color: row === 0 ? look.headerColor : '#555',
              outline: look.borderColor && '1px solid ' + look.borderColor,
            }}
          />
        );
      })}
    </span>
  );
}

function StyleGallery({
  looks,
  current,
  choose,
}: {
  looks: DocTableStyle[];
  current: string;
  choose: (style: string) => void;
}) {
  return (
    <Group name="Table Styles">
      <div className="doc-table-gallery" role="radiogroup" aria-label="Table styles">
        {looks.map((look) => (
          <button
            key={look.name}
            type="button"
            role="radio"
            aria-checked={look.name === current}
            aria-label={look.name}
            data-tip={look.name}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              choose(look.name);
            }}
          >
            <Tile look={look} />
          </button>
        ))}
      </div>
    </Group>
  );
}

export function SheetTableDesign() {
  const editor = useEditor();
  const { sheetTable, index, finder, mode } = useDocView();
  const block = index?.doc.blocks.find((b) => b.id === sheetTable);
  if (block?.kind !== 'sheetTable') return null;
  const sheet = editor.sheet;
  const canEdit = mode === 'Editing';
  return (
    <RibbonTab label="Table Design">
      <Group name="Workbook">
        <Button
          label="Edit in Sheet"
          text
          icon="doc:cell-value"
          disabled={!cellSource(block.ref, editor.sheets)}
          onClick={() => {
            const source = editor.workbook.docSheetRange(block.ref);
            goToRange(editor, source.sheet, source.range);
          }}
        />
        <Button
          label="Convert to Table"
          text
          icon="insert:table"
          disabled={!canEdit}
          onClick={() => {
            const table = editor.workbook.docSheetTable(sheet, block.id);
            if (
              finder?.perform({
                ops: [{ type: 'convertSheetTable', sheet, block: { kind: 'table', ...table } }],
                selection: cellCaret(table.rows[0]?.cells[0]),
              })
            ) {
              setDocView({ sheetTable: undefined });
              editor.focusGrid();
            }
          }}
        />
      </Group>
      {!block.formatting && canEdit && (
        <StyleGallery
          looks={editor.workbook.docTableStyles()}
          current={block.style ?? 'Table Grid'}
          choose={(style) => editor.apply({ type: 'setSheetTable', sheet, table: block.id, style })}
        />
      )}
    </RibbonTab>
  );
}
export function TableDesign() {
  const selected = useTable();
  const { workbook, focusGrid } = useEditor();
  const looks = useMemo(() => workbook.docTableStyles(), [workbook]);
  if (!selected) return null;
  const current = selected.grid.table.style ?? 'Table Grid';
  return (
    <RibbonTab label="Table Design">
      <StyleGallery
        looks={looks}
        current={current}
        choose={(style) => {
          runTable(tableStyle(style));
          focusGrid();
        }}
      />
      <Group name="Formatting">
        <MenuButton
          label="Shading"
          icon="fill-color"
          text
          menu={() =>
            colorEntries({
              value: selected.last.cell.shading,
              none: 'No Fill',
              onPick: (shading) => {
                runTable(cellSettings({ shading }));
                focusGrid();
              },
            })
          }
        />
        <MenuButton
          label="Borders"
          icon="border-all"
          text
          menu={() =>
            borders.map((mode) => ({ label: mode, run: () => runTable(setBorders(mode)) }))
          }
        />
      </Group>
    </RibbonTab>
  );
}

function DeleteCells({ close }: { close: () => void }) {
  const [what, setWhat] = useState<'Columns' | 'Rows'>('Columns');
  const { focusGrid } = useEditor();
  return (
    <RibbonDialog
      title="Delete Cells"
      action="OK"
      close={close}
      submit={() => {
        close();
        runTable(deleteBand(what));
        focusGrid();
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

export function TableLayout() {
  const selected = useTable();
  if (!selected) return null;
  const { last, bounds, grid } = selected;
  return (
    <RibbonTab label="Table Layout">
      <Group name="Rows and Columns">
        <MenuButton
          label="Delete"
          icon="insert:delete"
          text
          menu={() => [
            {
              label: 'Delete Cells…',
              run: () => openDialog((close) => <DeleteCells close={close} />),
            },
            ...(['Columns', 'Rows', 'Table'] as const).map((what) => ({
              label: 'Delete ' + what,
              run: () => runTable(deleteBand(what)),
            })),
          ]}
        />
        {(['Above', 'Below', 'Left', 'Right'] as const).map((side) => (
          <Button
            key={side}
            label={'Insert ' + side}
            icon={
              side === 'Above' || side === 'Below' ? 'insert-table-rows' : 'insert-table-columns'
            }
            text
            onClick={() => runTable(insertBand(side))}
          />
        ))}
      </Group>
      <Group name="Merge">
        <Button
          label="Merge Cells"
          icon="merge-cells"
          text
          disabled={!canMerge(selected)}
          onClick={() => runTable(mergeCells)}
        />
        <Button
          label="Split Cells"
          icon="unmerge-cells"
          text
          disabled={
            selected.cells.length !== 1 || (last.cell.span ?? 1) * (last.cell.rowSpan ?? 1) === 1
          }
          onClick={() => runTable(splitCells)}
        />
      </Group>
      <Group name="Alignment">
        {(
          [
            ['top', 'Align Top', 'align-top'],
            ['middle', 'Align Center', 'align-middle'],
            ['bottom', 'Align Bottom', 'align-bottom'],
          ] as const
        ).map(([v, label, icon]) => (
          <Button
            key={v}
            label={label}
            icon={icon}
            pressed={selected.cells.every((p) => (p.cell.vAlign ?? 'top') === v)}
            onClick={() => runTable(cellSettings({ vAlign: v }))}
          />
        ))}
      </Group>
      <Group name="Data">
        <Button
          label="Repeat Header Rows"
          icon="insert:table"
          text
          disabled={bounds.top > 0 && !grid.table.rows.slice(0, bounds.top).every((r) => r.header)}
          pressed={grid.table.rows.slice(0, bounds.bottom).every((r) => r.header)}
          onClick={() => runTable(repeatHeaders)}
        />
      </Group>
    </RibbonTab>
  );
}
