import type { Border, DocTableStyle } from '@usual-office/core/docs';
import { useMemo, useState } from 'react';
import { useEditorCommands } from '../../editor/editor.tsx';
import { useEditorFocus } from '../../editor/editorFocus.ts';
import { Button, Group, MenuButton, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { colorEntries } from '../../editor/ribbon/home/colors.tsx';
import { sameValues, useDocView, useDocState } from '../docState.ts';
import { runTable, rowHeights } from './actions.ts';
import {
  canMerge,
  cellSettings,
  deleteBand,
  insertBand,
  mergeCells,
  repeatHeaders,
  alignCells,
  distribute,
  fitTable,
  selectBand,
  setDimension,
  updateTable,
  tableSelection,
  tableStyle,
} from './commands.ts';
import { showTableDialog } from './TableDialogs.tsx';
import { borders, setBorders, styleOptions } from './borders.ts';
import { textLocked } from '../review/actions.ts';

const BORDER_ICONS: Record<(typeof borders)[number], string> = {
  'All Borders': 'border-all',
  'Outside Borders': 'border-outside',
  'Inside Borders': 'border-inside',
  'No Border': 'border-none',
  'Top Border': 'border-top',
  'Bottom Border': 'border-bottom',
  'Left Border': 'border-left',
  'Right Border': 'border-right',
  'Inside Horizontal Border': 'border-inside-h',
  'Inside Vertical Border': 'border-inside-v',
};

function useTable() {
  const { selection, index } = useDocView(
    (v) => ({ selection: v.selection, index: v.index }),
    sameValues,
  );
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
        {looks.slice(0, 5).map((look) => (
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
      <MenuButton
        label="More Table Styles"
        icon="insert:table"
        menu={() => [
          ...(['Plain', 'Grid', 'List'] as const).map((group) => ({
            type: 'custom' as const,
            label: group + ' Tables',
            render: (close: () => void) => (
              <section className="doc-expanded-styles">
                <strong>{group} Tables</strong>
                <div role="radiogroup" aria-label={group + ' Tables'} className="doc-table-gallery">
                  {looks
                    .filter((s) =>
                      group === 'Plain'
                        ? s.name.startsWith('Plain') || s.name === 'Table Grid'
                        : s.name.includes(group) && s.name !== 'Table Grid',
                    )
                    .map((s) => (
                      <button
                        key={s.name}
                        type="button"
                        role="radio"
                        aria-checked={s.name === current}
                        aria-label={s.name}
                        title={s.name}
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => {
                          close();
                          choose(s.name);
                        }}
                      >
                        <Tile look={s} />
                      </button>
                    ))}
                </div>
              </section>
            ),
          })),
          { type: 'divider' },
          { label: 'Clear', icon: 'clear', run: () => choose('Normal Table') },
        ]}
      />
    </Group>
  );
}

export function TableDesign() {
  const docState = useDocState();
  const selected = useTable();
  const {
    borderPainter,
    body,
    selectedLinkedTable,
    mode: editorMode,
  } = useDocView(
    (v) => ({
      borderPainter: v.borderPainter,
      body: v.body,
      selectedLinkedTable: v.selectedLinkedTable,
      mode: v.mode,
    }),
    sameValues,
  );
  const [pen, setPen] = useState<Border>({ style: 'solid', color: '#000000', weight: 4 });
  const { model, focusEditor, apply } = useEditorCommands();
  const looks = useMemo(() => model.docTableStyles(), [model]);
  const linked = body?.doc.blocks.find((b) => b.id === selectedLinkedTable);
  if (linked?.kind === 'linked' && linked.cached?.type === 'table') {
    const set = (style: string | undefined, look: number | undefined) =>
      apply({ type: 'setLinkedTableStyle', block: linked.id, style, look });
    return (
      <RibbonTab label="Table Design">
        <StyleGallery
          looks={looks}
          current={linked.style ?? 'Table Grid'}
          choose={(style) => {
            if (!textLocked(editorMode)) set(style, linked.look);
          }}
        />
        <Group name="Formatting">
          <MenuButton
            label="Table Style Options"
            icon="insert:table"
            menu={() =>
              styleOptions.map(([label, bit]) => ({
                label,
                checked: !!((linked.look ?? 0x420) & bit) !== bit >= 512,
                disabled: textLocked(editorMode),
                run: () => set(linked.style, (linked.look ?? 0x420) ^ bit),
              }))
            }
          />
        </Group>
      </RibbonTab>
    );
  }
  if (!selected) return null;
  const current = selected.grid.table.style ?? 'Table Grid';
  return (
    <RibbonTab label="Table Design">
      <StyleGallery
        looks={looks}
        current={current}
        choose={(style) => {
          runTable(tableStyle(style));
          focusEditor();
        }}
      />
      <Group name="Formatting">
        <MenuButton
          label="Table Style Options"
          icon="insert:table"
          menu={() =>
            styleOptions.map(([label, bit]) => ({
              label,
              checked: !!((selected.grid.table.look ?? 0x420) & bit) !== bit >= 512,
              run: () => runTable(updateTable((t) => ({ ...t, look: (t.look ?? 0x420) ^ bit }))),
            }))
          }
        />
        <MenuButton
          label="Table Color"
          icon="font-color"
          menu={() =>
            colorEntries({
              value: pen.color,
              none: undefined,
              onPick: (color) => setPen({ ...pen, color: color ?? '#000000' }),
            })
          }
        />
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
                focusEditor();
              },
            })
          }
        />
        <Button
          label="Border Painter"
          icon="border-all"
          pressed={!!borderPainter}
          onClick={() => {
            docState.set({ borderPainter: borderPainter ? undefined : pen });
            focusEditor();
          }}
        />
        <MenuButton
          label="Borders"
          icon="border-all"
          text
          menu={() => [
            ...borders.map((mode) => ({
              label: mode,
              icon: BORDER_ICONS[mode],
              run: () =>
                runTable(setBorders(mode, pen, looks.find((s) => s.name === current)?.borderColor)),
            })),
            {
              label: 'Weight',
              icon: 'doc:border-weight',
              submenu: [0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => ({
                label: w + ' pt',
                checked: pen.weight === w * 8,
                run: () => setPen({ ...pen, weight: w * 8 }),
              })),
            },
            {
              label: 'Style',
              icon: 'border-style',
              submenu: (['solid', 'dashed', 'dotted', 'double'] as const).map((style) => ({
                label: style.charAt(0).toUpperCase() + style.slice(1),
                checked: pen.style === style,
                run: () => setPen({ ...pen, style }),
              })),
            },
            {
              label: 'Color',
              icon: 'border-color',
              submenu: () =>
                colorEntries({
                  value: pen.color,
                  none: undefined,
                  onPick: (color) => setPen({ ...pen, color: color ?? '#000000' }),
                }),
            },
          ]}
        />
      </Group>
    </RibbonTab>
  );
}

function Dimension({ axis, value }: { axis: 'Height' | 'Width'; value: number }) {
  const focusEditor = useEditorFocus();
  return (
    <label className="doc-table-dimension">
      {axis}
      <input
        key={value}
        aria-label={axis}
        type="number"
        min="0.01"
        step="0.01"
        defaultValue={Number((value / 72).toFixed(3))}
        onBlur={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v) && v > 0 && v !== Number((value / 72).toFixed(3)))
            runTable(setDimension(axis, v * 72));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
            focusEditor();
          }
        }}
      />
      ″
    </label>
  );
}
export function TableLayout() {
  const docState = useDocState();
  const selected = useTable();
  if (!selected) return null;
  const { last, bounds, grid } = selected;
  return (
    <RibbonTab label="Table Layout">
      <Group name="Table">
        <MenuButton
          label="Select"
          text
          icon="insert:table"
          menu={() =>
            (['Cell', 'Column', 'Row', 'Table'] as const).map((what) => ({
              label: 'Select ' + what,
              icon: 'table:select-' + what.toLowerCase(),
              run: () => docState.view().finder?.select(selectBand(grid, last, what)),
            }))
          }
        />
      </Group>
      <Group name="Rows and Columns">
        <MenuButton
          label="Delete"
          icon="insert:delete"
          text
          menu={() => [
            {
              label: 'Delete Cells…',
              icon: 'delete-cells',
              run: () => showTableDialog('Delete Cells'),
            },
            ...(['Columns', 'Rows', 'Table'] as const).map((what) => ({
              label: 'Delete ' + what,
              icon: what === 'Table' ? 'table:delete-table' : 'delete-table-' + what.toLowerCase(),
              run: () => runTable(deleteBand(what)),
            })),
          ]}
        />
        <MenuButton
          label="Insert"
          text
          icon="insert-table-rows"
          menu={() =>
            (['Above', 'Below', 'Left', 'Right'] as const).map((side) => ({
              label: 'Insert ' + side,
              icon: 'table:insert-' + side.toLowerCase(),
              run: () => runTable(insertBand(side)),
            }))
          }
        />
      </Group>
      <Group name="Merge">
        <Button
          label="Merge Cells"
          icon="merge-cells"
          disabled={!canMerge(selected)}
          onClick={() => runTable(mergeCells)}
        />
        <Button
          label="Split Cells"
          icon="unmerge-cells"
          onClick={() => showTableDialog('Split Cells')}
        />
      </Group>
      <Group name="Alignment">
        <MenuButton
          label="Cell Alignment"
          icon="align-middle"
          menu={() => [
            {
              type: 'custom',
              label: 'Cell alignment',
              render: (close) => (
                <div className="doc-cell-alignment">
                  {(['top', 'middle', 'bottom'] as const).flatMap((v) =>
                    (['left', 'center', 'right'] as const).map((h) => {
                      const name =
                        'Align ' +
                        v.charAt(0).toUpperCase() +
                        v.slice(1) +
                        ' ' +
                        h.charAt(0).toUpperCase() +
                        h.slice(1);
                      return (
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={name}
                          title={name}
                          key={name}
                          style={{
                            alignItems: v === 'top' ? 'start' : v === 'bottom' ? 'end' : 'center',
                            justifyContent:
                              h === 'left' ? 'start' : h === 'right' ? 'end' : 'center',
                          }}
                          onClick={() => {
                            close();
                            runTable(alignCells(v, h));
                          }}
                        >
                          <span aria-hidden="true">≡</span>
                        </button>
                      );
                    }),
                  )}
                </div>
              ),
            },
          ]}
        />
        <Button
          label="Cell Margins"
          icon="insert:table"
          onClick={() => showTableDialog('Cell Margins')}
        />
      </Group>
      <Group name="Cell Size">
        <Dimension axis="Height" value={grid.table.rows[last.row]?.height ?? 15} />
        <Dimension
          axis="Width"
          value={grid.table.columns.slice(last.col, last.right).reduce((a, b) => a + b, 0)}
        />
        <MenuButton
          label="Distribute"
          icon="insert:table"
          menu={() =>
            (['Rows', 'Columns'] as const).map((axis) => ({
              label: 'Distribute ' + axis,
              icon: 'table:distribute-' + axis.toLowerCase(),
              run: () => runTable(distribute(axis, axis === 'Rows' ? rowHeights() : undefined)),
            }))
          }
        />
        <MenuButton
          label="AutoFit"
          icon="insert:table"
          menu={() =>
            (['Contents', 'Window', 'Fixed'] as const).map((mode) => ({
              label: mode === 'Fixed' ? 'Fixed Column Width' : 'AutoFit ' + mode,
              icon: mode === 'Fixed' ? 'table:fixed-width' : 'table:autofit-' + mode.toLowerCase(),
              run: () => runTable(fitTable(mode)),
            }))
          }
        />
      </Group>
      <Group name="Data">
        {(['Table Properties', 'Sort', 'Alt Text'] as const).map((kind) => (
          <Button
            key={kind}
            label={kind}
            icon={kind === 'Sort' ? 'sort-ascending' : 'insert:table'}
            disabled={kind === 'Sort' && grid.cells.some((p) => p.bottom - p.row > 1)}
            onClick={() => showTableDialog(kind)}
          />
        ))}
        <Button
          label="Repeat Header Rows"
          icon="insert:table"
          disabled={bounds.top > 0 && !grid.table.rows.slice(0, bounds.top).every((r) => r.header)}
          pressed={grid.table.rows.slice(0, bounds.bottom).every((r) => r.header)}
          onClick={() => runTable(repeatHeaders)}
        />
      </Group>
    </RibbonTab>
  );
}
