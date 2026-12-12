// The contextual Table tab as PowerPoint for the web has it (SLIDES-RIBBON-009, `67-` to `78-`):
// one tab, no Table Design and Layout, and the Format Table pane.
import type { LineSpec, Op, TableView } from '@usual-office/core/slides';
import { useState } from 'react';

import { Button, Group, MenuButton, openPane, RibbonTab } from '../../editor/ribbon/controls.tsx';
import { instanceOf } from '../../host.tsx';
import type { MenuEntry } from '../../editor/ribbon/menu.tsx';
import { run, selectedObjects } from '../commands.ts';
import { useDeckVersion } from '../hooks.ts';
import { colorMenu } from '../menus.tsx';
import { PX_PER_INCH, themeSwatches } from '../shapeCommands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { themeColor } from '../insert/dialogs.tsx';
import { plainText } from '../textEdit.ts';
import { type SlidesView, useView } from '../view.ts';
import {
  currentTable,
  deleteColumns,
  deleteRows,
  deleteTable,
  distribute,
  insertColumns,
  insertRows,
  isCell,
  mergeCells,
  selectPart,
  splitCell,
  target,
  targetCells,
  updateCells,
  useCellRange,
} from './tables.ts';

type Env = { book: SlidesBook; view: SlidesView };

const inches = (px: number) => `${(px / PX_PER_INCH).toFixed(2)}"`;
const fromInches = (text: string) => Number.parseFloat(text.replace(/["in\s]/g, '')) * PX_PER_INCH;

/** The pen Borders draws with: Weight ⌄ and the pen colour ⌄ set it. Each editor has its own. */
class Pen {
  width = 4 / 3;
  color = '#000000';
}
const penOf = (view: SlidesView) => instanceOf(view.editor, Pen, () => new Pen());

const WEIGHTS: [string, number][] = [
  ['1/4 pt', 0.25],
  ['1/2 pt', 0.5],
  ['3/4 pt', 0.75],
  ['1 pt', 1],
  ['1 1/2 pt', 1.5],
  ['2 1/4 pt', 2.25],
  ['3 pt', 3],
  ['4 1/2 pt', 4.5],
  ['6 pt', 6],
];

const MARGINS: [string, number, number][] = [
  ['Normal', 0.05, 0.1],
  ['None', 0, 0],
  ['Narrow', 0.05, 0.05],
  ['Wide', 0.15, 0.15],
];

type Border =
  | 'No Border'
  | 'All Borders'
  | 'Outside Borders'
  | 'Inside Borders'
  | 'Top Border'
  | 'Bottom Border'
  | 'Left Border'
  | 'Right Border'
  | 'Inside Horizontal Border'
  | 'Inside Vertical Border';

const BORDERS: [Border, string][][] = [
  [
    ['No Border', 'border-none'],
    ['All Borders', 'border-all'],
    ['Outside Borders', 'border-outside'],
    ['Inside Borders', 'border-inside'],
  ],
  [
    ['Top Border', 'border-top'],
    ['Bottom Border', 'border-bottom'],
    ['Left Border', 'border-left'],
    ['Right Border', 'border-right'],
  ],
  [
    ['Inside Horizontal Border', 'border-inside-h'],
    ['Inside Vertical Border', 'border-inside-v'],
  ],
];

/** Borders ⌄: each cell of the selection gets the sides the choice gives it, in the pen. */
function setBorders(book: SlidesBook, view: SlidesView, which: Border): void {
  const at = target(book, view);
  if (!at) return;
  const pen = penOf(view);
  const line: LineSpec = { width: pen.width, fill: { type: 'solid', color: pen.color } };
  const ops: Op[] = [];
  for (const c of at.t.cells) {
    if (c.merged || c.row < at.r0 || c.row > at.r1 || c.column < at.c0 || c.column > at.c1)
      continue;
    const top = c.row === at.r0;
    const bottom = c.row + c.rowSpan - 1 === at.r1;
    const left = c.column === at.c0;
    const right = c.column + c.columnSpan - 1 === at.c1;
    const sides: Record<string, boolean> = {
      'All Borders': true,
      'No Border': true,
      'Outside Borders': top || bottom || left || right,
      'Inside Borders': !top || !bottom || !left || !right,
    };
    const set = new Map<string, LineSpec | null>();
    const put = (side: string, on: boolean) => set.set(side, on ? line : null);
    if (which === 'No Border')
      for (const side of ['top', 'bottom', 'left', 'right'])
        set.set(side, { fill: { type: 'none' } });
    else if (which === 'All Borders')
      for (const side of ['top', 'bottom', 'left', 'right']) put(side, true);
    else if (which === 'Outside Borders' && sides['Outside Borders']) {
      if (top) put('top', true);
      if (bottom) put('bottom', true);
      if (left) put('left', true);
      if (right) put('right', true);
    } else if (which === 'Inside Borders') {
      if (!top) put('top', true);
      if (!bottom) put('bottom', true);
      if (!left) put('left', true);
      if (!right) put('right', true);
    } else if (which === 'Top Border' && top) put('top', true);
    else if (which === 'Bottom Border' && bottom) put('bottom', true);
    else if (which === 'Left Border' && left) put('left', true);
    else if (which === 'Right Border' && right) put('right', true);
    else if (which === 'Inside Horizontal Border') {
      if (!top) put('top', true);
      if (!bottom) put('bottom', true);
    } else if (which === 'Inside Vertical Border') {
      if (!left) put('left', true);
      if (!right) put('right', true);
    }
    if (set.size)
      ops.push({
        type: 'updateCells',
        cells: [c.name],
        set: { borders: Object.fromEntries(set) },
      } as unknown as Op);
  }
  book.seal();
  run(book, ops);
  book.seal();
}

/** The first selected cell, whose alignment and margins Align and Cell Margins show. */
function firstCell(book: SlidesBook, view: SlidesView) {
  const name = targetCells(book, view)[0];
  return name ? target(book, view)?.t.cells.find((c) => c.name === name) : undefined;
}

const near = (px: number, inch: number) => Math.abs(px - inch * PX_PER_INCH) < 0.5;

function hasMargins(cell: ReturnType<typeof firstCell>, tb: number, lr: number): boolean {
  if (!cell) return false;
  const m = cell.margins;
  return near(m.top, tb) && near(m.bottom, tb) && near(m.left, lr) && near(m.right, lr);
}

/** Align ⌄'s horizontal ones set the cells' paragraphs; the vertical ones their anchor. */
function alignCells(book: SlidesBook, view: SlidesView, align: string): void {
  const editing = view.state.editing;
  const names = isCell(editing?.id) ? [editing.id] : targetCells(book, view);
  book.seal();
  run(
    book,
    names.map((name) => ({
      type: 'formatParagraphs',
      target: name,
      from: 0,
      to: plainText(book, name).length,
      set: { align },
    })),
  );
  book.seal();
}

function setStyleOption(book: SlidesBook, t: TableView, option: keyof TableView['options']): void {
  book.seal();
  run(book, [
    { type: 'setTableStyle', table: t.id, options: { ...t.options, [option]: !t.options[option] } },
  ]);
  book.seal();
}

/** A style tile: a small table in the style's look, by its group and accent. */
function StyleTile({ name, group, book }: { name: string; group: string; book: SlidesBook }) {
  const accent = /Accent (\d)/.exec(name)?.[1];
  const color = accent ? themeColor(book, `accent${accent}`, '#4472c4') : themeColor(book, 'dk1');
  const dark = group === 'Dark';
  const medium = group === 'Medium';
  return (
    <svg viewBox="0 0 40 30" width="56" height="42" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((r) => (
        <rect
          key={r}
          x="1"
          y={1 + r * 5.6}
          width="38"
          height="5.6"
          fill={
            r === 0
              ? medium || dark
                ? color
                : '#ffffff'
              : dark
                ? color
                : medium && r % 2 === 1
                  ? color
                  : '#ffffff'
          }
          fillOpacity={r === 0 || dark ? 1 : medium && r % 2 === 1 ? 0.25 : 1}
          stroke={color}
          strokeWidth={group === 'Light' || r === 0 ? 0.6 : 0}
        />
      ))}
    </svg>
  );
}

const field = (label: string, value: string, commit: (px: number) => void) => (
  <label className="sl-pane-row">
    <span>{label}</span>
    <input
      key={value}
      defaultValue={value}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const px = fromInches(e.currentTarget.value);
        if (Number.isFinite(px) && px >= 0 && e.currentTarget.value !== value) commit(px);
      }}
    />
  </label>
);

function FormatTablePane({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  useView(view, (s) => s.editing);
  const at = target(book, view);
  const object = selectedObjects(book, view)[0];
  const [lock, setLock] = useState(false);
  if (!at || !object) return null;
  const row = at.t.rows[at.r0];
  const column = at.t.columns[at.c0];
  const resizeTable = (side: 'width' | 'height', px: number) => {
    const set: { width?: number; height?: number } = { [side]: px };
    const other = side === 'width' ? 'height' : 'width';
    if (lock && object[side] > 0) set[other] = (object[other] * px) / object[side];
    run(book, [{ type: 'updateShape', shape: object.id, set }]);
  };
  const m = firstCell(book, view)?.margins;
  const margin = (side: 'left' | 'right' | 'top' | 'bottom', px: number) =>
    updateCells(book, view, { margins: { [side]: px } });
  return (
    <div className="sl-format-table">
      <section className="sl-pane-section">
        <h3 className="sl-pane-section-head">Cell Size</h3>
        {row &&
          field('Height', inches(row[1]), (px) =>
            run(book, [{ type: 'setRowHeight', table: at.t.id, row: row[0], height: px }]),
          )}
        {column &&
          field('Width', inches(column[1]), (px) =>
            run(book, [{ type: 'setColumnWidth', table: at.t.id, column: column[0], width: px }]),
          )}
      </section>
      <section className="sl-pane-section">
        <h3 className="sl-pane-section-head">Table Size</h3>
        {field('Height', inches(object.height), (px) => resizeTable('height', px))}
        {field('Width', inches(object.width), (px) => resizeTable('width', px))}
        <label className="sl-pane-check">
          <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} />
          Lock Aspect Ratio
        </label>
      </section>
      <section className="sl-pane-section">
        <h3 className="sl-pane-section-head">Cell Margins</h3>
        {field('Left Margin', inches(m?.left ?? 9.6), (px) => margin('left', px))}
        {field('Right Margin', inches(m?.right ?? 9.6), (px) => margin('right', px))}
        {field('Top Margin', inches(m?.top ?? 4.8), (px) => margin('top', px))}
        {field('Bottom Margin', inches(m?.bottom ?? 4.8), (px) => margin('bottom', px))}
      </section>
    </div>
  );
}

/** Format Table: the Format Table pane. */
export function openFormatTable(book: SlidesBook, view: SlidesView): void {
  openPane(
    {
      id: 'slides-format-table',
      title: 'Format Table',
      render: () => <FormatTablePane book={book} view={view} />,
    },
    view.editor,
  );
}

/** The cell's Split: a merged cell back into its cells. */
function mergedCell(book: SlidesBook, view: SlidesView) {
  const at = target(book, view);
  const cell = at?.t.cells.find((c) => !c.merged && c.row === at.r0 && c.column === at.c0);
  return cell && (cell.rowSpan > 1 || cell.columnSpan > 1) ? cell : undefined;
}

export function splitMerged(book: SlidesBook, view: SlidesView): void {
  const cell = mergedCell(book, view);
  if (cell) splitCell(book, view, cell.columnSpan, cell.rowSpan);
}

export function TableTab({ book, view }: Env) {
  useDeckVersion(book);
  useView(view, (s) => s.objects);
  useView(view, (s) => s.editing);
  const range = useCellRange(view);
  const t = currentTable(book, view);
  if (!t) return <RibbonTab label="Table">{null}</RibbonTab>;
  const many = !!range && (range.from[0] !== range.to[0] || range.from[1] !== range.to[1]);
  const borderEntries = (): MenuEntry[] => [
    { type: 'heading', label: 'Borders' },
    ...BORDERS.flatMap((row, i) => [
      ...(i ? [{ type: 'divider' as const }] : []),
      ...row.map(([label, icon]) => ({ label, icon, run: () => setBorders(book, view, label) })),
    ]),
  ];
  return (
    <RibbonTab label="Table">
      <Group name="Table">
        <MenuButton
          label="Select"
          icon="table:select-table"
          menu={() => [
            {
              label: 'Select Table',
              icon: 'table:select-table',
              run: () => selectPart(book, view, 'table'),
            },
            {
              label: 'Select Column',
              icon: 'table:select-column',
              run: () => selectPart(book, view, 'column'),
            },
            {
              label: 'Select Row',
              icon: 'table:select-row',
              run: () => selectPart(book, view, 'row'),
            },
          ]}
        />
        <MenuButton
          label="Delete"
          icon="delete-cells"
          text
          menu={() => [
            { label: 'Delete Columns', run: () => deleteColumns(book, view) },
            { label: 'Delete Rows', run: () => deleteRows(book, view) },
            {
              label: 'Delete Table',
              icon: 'table:delete-table',
              run: () => deleteTable(book, view),
            },
          ]}
        />
        <MenuButton
          label="Insert"
          icon="insert-table-rows"
          text
          menu={() => [
            {
              label: 'Insert Above',
              icon: 'table:insert-above',
              run: () => insertRows(book, view, false),
            },
            {
              label: 'Insert Below',
              icon: 'table:insert-below',
              run: () => insertRows(book, view, true),
            },
            {
              label: 'Insert Left',
              icon: 'table:insert-left',
              run: () => insertColumns(book, view, false),
            },
            {
              label: 'Insert Right',
              icon: 'table:insert-right',
              run: () => insertColumns(book, view, true),
            },
          ]}
        />
      </Group>
      <Group name="Merge">
        <Button
          label="Merge"
          icon="merge-cells"
          text
          disabled={!many}
          onClick={() => mergeCells(book, view)}
        />
        <Button
          label="Split"
          icon="unmerge-cells"
          text
          disabled={!mergedCell(book, view)}
          onClick={() => splitMerged(book, view)}
        />
      </Group>
      <Group name="Size">
        <Button
          label="Format Table"
          icon="insert:table"
          text
          onClick={() => openFormatTable(book, view)}
        />
        <MenuButton
          label="Distribute"
          icon="table:distribute-columns"
          text
          menu={() => [
            {
              label: 'Distribute Rows',
              icon: 'table:distribute-rows',
              run: () => distribute(book, view, 'rows'),
            },
            {
              label: 'Distribute Columns',
              icon: 'table:distribute-columns',
              run: () => distribute(book, view, 'columns'),
            },
          ]}
        />
      </Group>
      <Group name="Alignment">
        <MenuButton
          label="Align"
          icon="align-middle"
          text
          menu={() => {
            const cell = firstCell(book, view);
            return [
              { type: 'heading', label: 'Alignment' },
              ...(
                [
                  ['Align Left', 'align-left', 'l', 'left'],
                  ['Center', 'align-center', 'ctr', 'center'],
                  ['Align Right', 'align-right', 'r', 'right'],
                ] as const
              ).map(([label, icon, align, read]) => ({
                label,
                icon,
                checked: cell?.align === read,
                run: () => alignCells(book, view, align),
              })),
              { type: 'divider' as const },
              ...(
                [
                  ['Align Top', 'align-top', 'top'],
                  ['Center Vertically', 'align-middle', 'middle'],
                  ['Align Bottom', 'align-bottom', 'bottom'],
                ] as const
              ).map(([label, icon, anchor]) => ({
                label,
                icon,
                checked: cell?.anchor === anchor,
                run: () => updateCells(book, view, { anchor }),
              })),
            ];
          }}
        />
        <MenuButton
          label="Cell Margins"
          icon="sinsert:cell-margins"
          text
          menu={() => [
            ...MARGINS.map(([label, tb, lr]) => ({
              label,
              checked: hasMargins(firstCell(book, view), tb, lr),
              preview: [`Top: ${tb}"`, `Bottom: ${tb}"`, `Left: ${lr}"`, `Right: ${lr}"`],
              run: () =>
                updateCells(book, view, {
                  margins: {
                    top: tb * PX_PER_INCH,
                    bottom: tb * PX_PER_INCH,
                    left: lr * PX_PER_INCH,
                    right: lr * PX_PER_INCH,
                  },
                }),
            })),
            { label: 'Custom Margins…', run: () => openFormatTable(book, view) },
          ]}
        />
      </Group>
      <Group name="Table Styles">
        <MenuButton
          label="Style Options"
          icon="sinsert:table-styles"
          text
          menu={() => [
            { type: 'heading', label: 'Style Options' },
            ...(
              [
                ['Header Row', 'firstRow'],
                ['First Column', 'firstCol'],
                ['Total Row', 'lastRow'],
                ['Last Column', 'lastCol'],
                ['Banded Rows', 'bandRow'],
                ['Banded Columns', 'bandCol'],
              ] as const
            ).map(([label, option]) => ({
              label,
              checked: !!t.options[option],
              keepOpen: true,
              run: () => {
                const now = currentTable(book, view);
                if (now) setStyleOption(book, now, option);
              },
            })),
          ]}
        />
        <MenuButton
          label="Table Styles"
          menuClassName="sl-table-styles"
          menu={() => [
            { type: 'heading', label: 'Table Styles' },
            {
              type: 'custom',
              label: 'Styles',
              render: (close) => (
                <div className="sl-table-style-grid" role="group" aria-label="Table Styles">
                  {book.deck.tableStyles().map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      aria-label={s.name}
                      data-tip={s.name}
                      aria-pressed={t.style === s.id}
                      onClick={() => {
                        close();
                        book.seal();
                        run(book, [{ type: 'setTableStyle', table: t.id, style: s.id }]);
                        book.seal();
                      }}
                    >
                      <StyleTile name={s.name} group={s.group} book={book} />
                    </button>
                  ))}
                </div>
              ),
            },
            {
              label: 'Clear Table',
              run: () => run(book, [{ type: 'setTableStyle', table: t.id, style: null }]),
            },
          ]}
        />
      </Group>
      <Group name="Shading">
        <MenuButton
          label="Shading"
          icon="fill-color"
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorMenu({
              value: undefined,
              none: 'No Fill',
              more: 'Cell Shading More Colors...',
              theme: themeSwatches(book),
              onPick: (color) =>
                updateCells(book, view, {
                  fill: color ? { type: 'solid', color } : { type: 'none' },
                }),
            })
          }
        />
      </Group>
      <Group name="Borders">
        <MenuButton label="Borders" icon="border-all" text menu={borderEntries} />
        <MenuButton
          label="Weight"
          icon="doc:border-weight"
          text
          menu={() =>
            WEIGHTS.map(([label, pt]) => ({
              label,
              checked: Math.abs(penOf(view).width - (pt * 4) / 3) < 0.01,
              run: () => {
                penOf(view).width = (pt * 4) / 3;
              },
            }))
          }
        />
        <MenuButton
          label="Pen Color"
          icon="border-color"
          menuRole="dialog"
          menuClassName="x-color-menu"
          menu={() =>
            colorMenu({
              value: penOf(view).color,
              theme: themeSwatches(book),
              onPick: (color) => {
                if (color) penOf(view).color = color;
              },
            })
          }
        />
      </Group>
    </RibbonTab>
  );
}
