import { may, mayDeleteLines, protectedSheet, selectionEditable } from '../../protection/policy.ts';
// Home's dropdowns, with exactly Excel's items (spec/reference/excel, 20, 21, 30–44), and what
// each does.

import { copiedSheet, copySheet } from '../../sheetClipboard.ts';
import {
  type Border,
  type BorderPreset,
  type BorderStyle,
  type ClearMode,
  type HomeNumberFormat,
  type Op,
  homeNumberFormat,
  type Range,
} from '@usual-office/core/sheets';
import { useState } from 'react';

import { BORDER_TOOLS, chooseBorderTool } from '../../borders/drawing.ts';
import { canPaste, pasteFromMenu, snapshot } from '../../clipboard.ts';
import { type Editor, useEditor } from '../../editor.tsx';
import { sheetFilter, toggleFilter } from '../../filter/sheetFilter.ts';
import { openGoTo } from '../../find/GoToDialog.tsx';
import { addressOf } from '../../formula/tokens.ts';
import { fitOps } from '../../gridFit.ts';
import { pasteCommand, pasteSpecialCommands } from '../../pasteCommands.ts';
import { columnAt, rowAt } from '../../sheetData.ts';
import { DEFAULT_COLUMN_WIDTH, DEFAULT_ROW_HEIGHT } from '../../gridGeometry.ts';
import { contains, parseSelection } from '../../gridSelection.ts';
import { clearedLinks } from '../../links/links.ts';
import { deleteLines, insertLines } from '../../menu/rowColumnItems.ts';
import { openPanel } from '../../panels.ts';
import { sheetTables } from '../../table/tableActions.ts';
import { insertOps, tableAt } from '../../table/tableModel.ts';
import { RibbonField } from '../../../editor/ribbon/controls.tsx';
import { openCustomSort, quickSort } from '../data/sort.tsx';
import { Icon } from '../../../editor/ribbon/Icon.tsx';
import type { MenuEntry } from '../../../editor/ribbon/menu.tsx';
import { colorEntries } from './colors.tsx';
import { conditionalEntries, openHighlightRules } from './conditional.tsx';
import { openFormatCells } from './formatCells.ts';
import { activeFormat, formatSelection, setFormat, stepFont, toggle } from './format.ts';
import { mergeEntries, mergeOrUnmerge } from './merge.tsx';
import { cellStylesEntries, formatTableEntries } from './galleries.tsx';
// Asks the editor's sheet tabs (doc/DocumentTabs.tsx) to rename the active sheet: sent to the
// editor's root, so that only its own tabs hear it.
const renameActiveSheet = (at: InScope) =>
  (instanceIn(at).root.current ?? window).dispatchEvent(new Event('rename-sheet'));
import { Select } from '../Select.tsx';
import { openDialog } from '../hosts.tsx';
import { RibbonDialog } from '../RibbonDialog.tsx';
import { type InScope, instanceIn } from '../../scope.ts';

export { conditionalEntries, openHighlightRules, mergeEntries, mergeOrUnmerge };
export { cellStylesEntries, formatTableEntries };

// ─── Clipboard ───────────────────────────────────────────────────────────────────────────────

export function pasteEntries(editor: Editor): MenuEntry[] {
  return [
    {
      ...pasteCommand,
      disabled: !selectionEditable(editor),
      run: () => void pasteFromMenu(editor, 'all'),
    },
    { type: 'divider' },
    { type: 'heading', label: 'Paste Special' },
    ...pasteSpecialCommands.map(({ mode, ...command }) => ({
      ...command,
      disabled: !canPaste(editor, mode),
      run: () => void pasteFromMenu(editor, mode),
    })),
  ];
}

// ─── Font ────────────────────────────────────────────────────────────────────────────────────

export function moreFontEntries(editor: Editor): MenuEntry[] {
  return [
    { type: 'heading', label: 'More Font Options' },
    {
      label: 'Grow Font',
      icon: 'grow-font',
      shortcut: 'mod+shift+>',
      run: () => stepFont(editor, 1),
    },
    {
      label: 'Shrink Font',
      icon: 'shrink-font',
      shortcut: 'mod+shift+<',
      run: () => stepFont(editor, -1),
    },
    { label: 'Italic', icon: 'italic', shortcut: 'mod+i', run: () => toggle(editor, 'italic') },
    {
      label: 'Underline',
      icon: 'underline',
      shortcut: 'mod+u',
      run: () => toggle(editor, 'underline'),
    },
    { label: 'Strikethrough', icon: 'strikethrough', run: () => toggle(editor, 'strikethrough') },
    {
      label: 'Double Underline',
      icon: 'double-underline',
      run: () => toggle(editor, 'doubleUnderline'),
    },
    {
      label: 'Superscript',
      icon: 'superscript',
      run: () =>
        setFormat(editor, {
          baseline: activeFormat(editor).baseline === 'superscript' ? null : 'superscript',
        }),
    },
    {
      label: 'Subscript',
      icon: 'subscript',
      run: () =>
        setFormat(editor, {
          baseline: activeFormat(editor).baseline === 'subscript' ? null : 'subscript',
        }),
    },
    { label: 'More Font Styles', icon: 'font-styles', run: () => openFormatCells(editor, 'font') },
  ];
}

// ─── Borders ─────────────────────────────────────────────────────────────────────────────────

/** The Borders grid, in Excel's order and with its names. */
export const BORDER_PRESETS: { preset: BorderPreset; name: string; icon: string }[] = [
  { preset: 'none', name: 'No Border', icon: 'border-none' },
  { preset: 'bottom', name: 'Bottom Border', icon: 'border-bottom' },
  { preset: 'top', name: 'Top Border', icon: 'border-top' },
  { preset: 'left', name: 'Left Border', icon: 'border-left' },
  { preset: 'right', name: 'Right Border', icon: 'border-right' },
  { preset: 'all', name: 'All Borders', icon: 'border-all' },
  { preset: 'outside', name: 'Outside Borders', icon: 'border-outside' },
  { preset: 'thickOutside', name: 'Thick Box Border', icon: 'border-thick-box' },
  { preset: 'doubleBottom', name: 'Bottom Double Border', icon: 'border-double-bottom' },
  { preset: 'thickBottom', name: 'Thick Bottom Border', icon: 'border-thick-bottom' },
  { preset: 'topAndBottom', name: 'Top and Bottom Border', icon: 'border-top-bottom' },
  {
    preset: 'topAndThickBottom',
    name: 'Top and Thick Bottom Border',
    icon: 'border-top-thick-bottom',
  },
  {
    preset: 'topAndDoubleBottom',
    name: 'Top and Double Bottom Border',
    icon: 'border-top-double-bottom',
  },
  { preset: 'insideHorizontal', name: 'Inside Horizontal Border', icon: 'border-inside-h' },
  { preset: 'insideVertical', name: 'Inside Vertical Border', icon: 'border-inside-v' },
  { preset: 'inside', name: 'Inside Borders', icon: 'border-inside' },
];

export function applyBorders(editor: Editor, preset: BorderPreset, pen: Border) {
  const { sheet, ranges } = editor;
  return editor.apply(
    ranges.flatMap((range): Op[] => [
      { type: 'applyBorderPreset', sheet, range, preset, pen },
      ...(preset === 'none'
        ? [
            {
              type: 'setFormat' as const,
              sheet,
              range,
              format: { diagonalUp: null, diagonalDown: null },
            },
          ]
        : []),
    ]),
  );
}

export const LINE_STYLES: { label: string; style: BorderStyle }[] = [
  { label: 'Thin', style: 'solid' },
  { label: 'Dashed', style: 'dashed' },
  { label: 'Dotted', style: 'dotted' },
  { label: 'Medium', style: 'solidMedium' },
  { label: 'Thick', style: 'solidThick' },
  { label: 'Double', style: 'double' },
];

/** A sample of a line style, as the Border Style menu shows it. */
export function LineSample({ style, width = 64 }: { style: BorderStyle; width?: number }) {
  const line = { stroke: 'currentColor', fill: 'none' };
  const thickness = style === 'solidMedium' ? 2 : style === 'solidThick' ? 3 : 1;
  return (
    <svg width={width} height={10} aria-hidden="true" className="line-sample">
      {style === 'double' ? (
        <path d={`M0 3.5h${width}M0 6.5h${width}`} {...line} strokeWidth={1} />
      ) : (
        <path
          d={`M0 5h${width}`}
          {...line}
          strokeWidth={thickness}
          strokeDasharray={style === 'dashed' ? '4 3' : style === 'dotted' ? '1 1' : undefined}
        />
      )}
    </svg>
  );
}

function BorderGrid({
  apply,
  close,
}: {
  apply: (preset: (typeof BORDER_PRESETS)[number]) => void;
  close: () => void;
}) {
  return (
    <div className="x-border-grid" role="group" aria-label="Borders">
      {BORDER_PRESETS.map((preset) => (
        <button
          key={preset.preset}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className="x-tile x-icon-tile"
          aria-label={preset.name}
          data-tip={preset.name}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            close();
            apply(preset);
          }}
        >
          <Icon icon={preset.icon} />
        </button>
      ))}
    </div>
  );
}

export function bordersEntries(
  editor: Editor,
  pen: Border,
  setPen: (pen: Border) => void,
  apply: (preset: (typeof BORDER_PRESETS)[number]) => void,
): MenuEntry[] {
  return [
    {
      type: 'custom',
      label: 'Borders',
      render: (close) => <BorderGrid apply={apply} close={close} />,
    },
    { type: 'divider' },
    ...BORDER_TOOLS.map(({ mode, name, icon }) => ({
      label: name,
      icon,
      run: () => chooseBorderTool(editor, mode, pen),
    })),
    {
      label: 'Border Color',
      icon: 'border-color',
      submenu: () =>
        colorEntries({
          scope: editor,
          value: pen.color,
          none: 'Automatic',
          onPick: (color) => {
            setPen({ ...pen, color: color ?? '#000000' });
            editor.focusGrid();
          },
        }),
    },
    {
      label: 'Border Style',
      icon: 'border-style',
      submenu: () =>
        LINE_STYLES.map(({ label, style }) => ({
          label,
          ariaLabel: label,
          icon: <LineSample style={style} width={40} />,
          checked: pen.style === style,
          run: () => {
            setPen({ ...pen, style });
            editor.focusGrid();
          },
        })),
    },
    { type: 'divider' },
    {
      label: 'More Border Styles',
      icon: 'more-borders',
      run: () => openFormatCells(editor, 'border'),
    },
  ];
}

// ─── Alignment ───────────────────────────────────────────────────────────────────────────────

function AlignmentButtons({ editor, close }: { editor: Editor; close: () => void }) {
  const format = activeFormat(editor);
  const horizontal = format.horizontalAlign;
  const vertical = format.verticalAlign ?? 'bottom';
  const button = (label: string, icon: string, on: boolean, run: () => void) => (
    <button
      key={label}
      type="button"
      role="menuitemradio"
      aria-label={label}
      aria-checked={on}
      tabIndex={-1}
      className="x-tile x-icon-tile"
      data-tip={label}
      onPointerDown={(e) => e.preventDefault()}
      onClick={() => {
        close();
        run();
      }}
    >
      <Icon icon={icon} />
    </button>
  );
  return (
    <div className="x-align-grid">
      {(
        [
          ['Align Left', 'align-left', 'left'],
          ['Center', 'align-center', 'center'],
          ['Align Right', 'align-right', 'right'],
        ] as const
      ).map(([label, icon, value]) =>
        button(label, icon, horizontal === value, () =>
          formatSelection(editor, { horizontalAlign: horizontal === value ? null : value }),
        ),
      )}
      {(
        [
          ['Top Align', 'align-top', 'top'],
          ['Middle Align', 'align-middle', 'middle'],
          ['Bottom Align', 'align-bottom', 'bottom'],
        ] as const
      ).map(([label, icon, value]) =>
        button(label, icon, vertical === value, () =>
          formatSelection(editor, { verticalAlign: value }),
        ),
      )}
    </div>
  );
}

export function alignmentEntries(editor: Editor): MenuEntry[] {
  const format = activeFormat(editor);
  const indent = format.indent ?? 0;
  const rotation = format.rotation ?? 0;
  const rotate = (value: 45 | -45 | 90 | -90 | 'vertical') => () =>
    formatSelection(editor, { rotation: rotation === value ? null : value });
  return [
    { type: 'heading', label: 'Text Alignment' },
    {
      type: 'custom',
      label: 'Text Alignment',
      render: (close) => <AlignmentButtons editor={editor} close={close} />,
    },
    { type: 'divider' },
    { type: 'heading', label: 'Indent' },
    {
      label: 'Increase Indent',
      icon: 'indent-increase',
      disabled: indent >= 15,
      run: () => formatSelection(editor, { indent: Math.min(15, indent + 1) }),
    },
    {
      label: 'Decrease Indent',
      icon: 'indent-decrease',
      disabled: indent === 0,
      run: () => formatSelection(editor, { indent: Math.max(0, indent - 1) || null }),
    },
    { type: 'divider' },
    { type: 'heading', label: 'Orientation' },
    { label: 'Diagonal Up (45 deg)', icon: 'orient-up', run: rotate(45) },
    { label: 'Diagonal Down (-45 deg)', icon: 'orient-down', run: rotate(-45) },
    { label: 'Vertical by Letter', icon: 'orient-vertical', run: rotate('vertical') },
    { label: 'Rotate Up (90 deg)', icon: 'rotate-up', run: rotate(90) },
    { label: 'Rotate Down (-90 deg)', icon: 'rotate-down', run: rotate(-90) },
    { type: 'divider' },
    {
      label: 'More Alignment Styles',
      icon: 'more-alignment',
      run: () => openFormatCells(editor, 'alignment'),
    },
  ];
}

// ─── Number ──────────────────────────────────────────────────────────────────────────────────

export function accountingFormat(preset: HomeNumberFormat) {
  return homeNumberFormat(preset);
}

export function accountingEntries(editor: Editor): MenuEntry[] {
  const choose = (preset: HomeNumberFormat) => () =>
    formatSelection(editor, { numberFormat: homeNumberFormat(preset) });
  return [
    { label: '$ English (United States)', run: choose('accountingDollar') },
    { label: '£ English (United Kingdom)', run: choose('accountingPound') },
    { label: '€ Euro (€ 123)', run: choose('accountingEuro') },
    { label: '¥ Chinese (Simplified, Mainland China)', run: choose('accountingYuan') },
    { label: 'CHF French (Switzerland)', run: choose('accountingFranc') },
    { type: 'divider' },
    { label: 'More Accounting Formats...', run: () => openFormatCells(editor, 'number') },
  ];
}

// ─── Cells ───────────────────────────────────────────────────────────────────────────────────

/** Whether the last range is whole rows or whole columns. */
function wholeLines(editor: Editor): 'row' | 'col' | undefined {
  const { last } = editor.selection;
  const { rowCount, columnCount } = editor.view.layout;
  if (last.startCol === 0 && last.endCol === columnCount - 1) return 'row';
  if (last.startRow === 0 && last.endRow === rowCount - 1) return 'col';
}

function shiftCells(editor: Editor, op: 'insertCells' | 'deleteCells', axis: 'row' | 'col') {
  const range = editor.selection.last;
  const sheet = editor.sheet;
  editor.apply(
    op === 'insertCells'
      ? { type: op, sheet, range, shift: axis === 'row' ? 'down' : 'right' }
      : { type: op, sheet, range, shift: axis === 'row' ? 'up' : 'left' },
  );
  editor.focusGrid();
}

/** Insert's main part: rows for whole rows, columns for whole columns, else cells down. */
export function insertCells(editor: Editor) {
  const whole = wholeLines(editor);
  if (whole !== undefined) insertLines(editor, whole, false);
  else shiftCells(editor, 'insertCells', 'row');
  editor.focusGrid();
}

function activeTable(editor: Editor) {
  const { row, col } = editor.selection.active;
  return tableAt(sheetTables(editor), row, col);
}

function freeSheetName(editor: Editor) {
  const names = new Set(editor.workbook.sheets().map(({ name }) => name.toLowerCase()));
  let n = 1;
  while (names.has(`sheet${n}`)) n++;
  return `Sheet${n}`;
}

export function insertSheet(editor: Editor) {
  editor.apply({ type: 'addSheet', id: crypto.randomUUID(), name: freeSheetName(editor) });
}

export function insertEntries(editor: Editor): MenuEntry[] {
  const table = activeTable(editor);
  const { copied } = snapshot();
  const at = editor.selection.active;
  return [
    {
      label: 'Insert Copied Cells...',
      icon: 'insert-copied',
      disabled: protectedSheet(editor) || copied === undefined,
      run: () => {
        if (copied === undefined) return;
        editor.apply({
          type: 'insertCopiedCells',
          sheet: editor.sheet,
          at,
          source: editor.workbook.copyRange(copied.sheet, copied.range),
          shift: 'down',
        });
        editor.focusGrid();
      },
    },
    { type: 'divider' },
    {
      label: 'Insert Rows Above',
      disabled: !may(editor, 'insertRows'),
      icon: 'insert-rows',
      shortcut: 'mod+alt+=',
      run: () => insertLines(editor, 'row', false),
    },
    {
      label: 'Insert Columns to the Left',
      disabled: !may(editor, 'insertColumns'),
      icon: 'insert-columns',
      run: () => insertLines(editor, 'col', false),
    },
    { type: 'divider' },
    {
      label: 'Insert Table Rows Above',
      icon: 'insert-table-rows',
      disabled: protectedSheet(editor) || table === undefined,
      run: () => {
        if (table !== undefined) editor.apply(insertOps(editor.sheet, table, at, 'above'));
      },
    },
    {
      label: 'Insert Table Columns to the Left',
      icon: 'insert-table-columns',
      disabled: protectedSheet(editor) || table === undefined,
      run: () => {
        if (table !== undefined) editor.apply(insertOps(editor.sheet, table, at, 'left'));
      },
    },
    { type: 'divider' },
    {
      label: 'Insert Cells & Shift Right',
      disabled: protectedSheet(editor),
      icon: 'insert-shift-right',
      run: () => shiftCells(editor, 'insertCells', 'col'),
    },
    {
      label: 'Insert Cells & Shift Down',
      disabled: protectedSheet(editor),
      icon: 'insert-shift-down',
      run: () => shiftCells(editor, 'insertCells', 'row'),
    },
    { type: 'divider' },
    {
      label: 'Insert Sheet',
      disabled: editor.workbook.structureProtected(),
      icon: 'insert-sheet',
      run: () => insertSheet(editor),
    },
  ];
}

export function deleteEntries(editor: Editor): MenuEntry[] {
  const table = activeTable(editor);
  const { last } = editor.selection;
  const visible = editor.sheets.filter((s) => !s.hidden);
  return [
    {
      label: 'Delete Sheet Rows',
      disabled: !mayDeleteLines(editor, 'row'),
      icon: 'delete-rows',
      run: () => deleteLines(editor, 'row'),
    },
    {
      label: 'Delete Sheet Columns',
      disabled: !mayDeleteLines(editor, 'col'),
      icon: 'delete-columns',
      run: () => deleteLines(editor, 'col'),
    },
    { type: 'divider' },
    {
      label: 'Delete Table Rows',
      icon: 'delete-table-rows',
      disabled: protectedSheet(editor) || table === undefined,
      run: () => {
        if (table !== undefined)
          editor.apply({
            type: 'deleteTableRows',
            table: table.id,
            start: last.startRow,
            end: last.endRow,
          });
      },
    },
    {
      label: 'Delete Table Columns',
      icon: 'delete-table-columns',
      disabled: protectedSheet(editor) || table === undefined,
      run: () => {
        if (table !== undefined)
          editor.apply({
            type: 'deleteTableColumns',
            table: table.id,
            start: last.startCol,
            end: last.endCol,
          });
      },
    },
    { type: 'divider' },
    {
      label: 'Delete Cells & Shift Left',
      disabled: protectedSheet(editor),
      icon: 'delete-shift-left',
      run: () => shiftCells(editor, 'deleteCells', 'col'),
    },
    {
      label: 'Delete Cells & Shift Up',
      disabled: protectedSheet(editor),
      icon: 'delete-shift-up',
      run: () => shiftCells(editor, 'deleteCells', 'row'),
    },
    { type: 'divider' },
    {
      label: 'Delete Sheet',
      icon: 'delete-sheet',
      disabled: editor.workbook.structureProtected() || visible.length <= 1,
      run: () => editor.apply({ type: 'removeSheet', sheet: editor.sheet }),
    },
  ];
}

/** The size dialog of Row Height… and Column Width…. */
function SizeDialog({ axis, close }: { axis: 'row' | 'col'; close: () => void }) {
  const editor = useEditor();
  const { last } = editor.selection;
  const [start, end] = axis === 'row' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
  const { layout } = editor.view;
  const current =
    axis === 'row'
      ? (rowAt(layout, start)?.height ?? DEFAULT_ROW_HEIGHT)
      : (columnAt(layout, start)?.width ?? DEFAULT_COLUMN_WIDTH);
  const [pixels, setPixels] = useState(false);
  const display = (size: number, asPixels: boolean) => {
    if (asPixels) return String(size);
    const units = axis === 'row' ? (size * 3) / 4 : size < 12 ? size / 12 : (size - 5) / 7;
    return String(Number(units.toFixed(2)));
  };
  const [text, setText] = useState(() => display(current, false));
  const value = Number(text);
  const size = pixels
    ? value
    : Math.round(axis === 'row' ? (value * 4) / 3 : value < 1 ? value * 12 : value * 7 + 5);
  const valid = text !== '' && Number.isInteger(size) && size >= 2 && size <= 2000;
  const changeUnits = (next: boolean) => {
    setText(display(valid ? size : current, next));
    setPixels(next);
  };
  const sheet = editor.sheet;
  return (
    <RibbonDialog
      title={axis === 'row' ? 'Row Height' : 'Column Width'}
      className="x-size-dialog"
      action="OK"
      close={close}
      disabled={!valid}
      submit={() => {
        if (
          editor.apply(
            axis === 'row'
              ? { type: 'setRowHeight', sheet, start, end, height: size }
              : { type: 'setColumnWidth', sheet, start, end, width: size },
          )
        ) {
          close();
          editor.focusGrid();
        }
      }}
    >
      <RibbonField label="Value">
        <input
          inputMode={pixels ? 'numeric' : 'decimal'}
          autoFocus
          value={text}
          onChange={(e) => setText(e.currentTarget.value.trim())}
        />
      </RibbonField>
      <div className="x-size-units" role="radiogroup" aria-label="Units">
        <label>
          <input
            type="radio"
            name="size-units"
            checked={!pixels}
            onChange={() => changeUnits(false)}
          />
          Default units
          <span
            title={axis === 'row' ? 'Row height in points' : 'Column width in characters'}
            aria-label={axis === 'row' ? 'Row height in points' : 'Column width in characters'}
          >
            ⓘ
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="size-units"
            checked={pixels}
            onChange={() => changeUnits(true)}
          />
          Pixels
        </label>
      </div>
    </RibbonDialog>
  );
}

function autoFit(editor: Editor, axis: 'row' | 'col') {
  const { last } = editor.selection;
  const { cells, formats, merges, layout } = editor.view;
  const content = {
    cells,
    formatAt: (row: number, col: number) => formats.at(row, col),
    merges,
    columnWidth: (col: number) => columnAt(layout, col)?.width ?? DEFAULT_COLUMN_WIDTH,
  };
  const [start, end] = axis === 'row' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
  const ops = fitOps(editor.sheet, axis, [[start, end]], content);
  editor.apply(ops);
  editor.focusGrid();
}

/** Reorder Sheet…: where the open sheet goes among the others. */
function ReorderDialog({ close }: { close: () => void }) {
  const editor = useEditor();
  const at = editor.sheets.findIndex((s) => s.id === editor.sheet);
  const [to, setTo] = useState(at);
  return (
    <RibbonDialog
      title="Reorder Sheet"
      action="OK"
      close={close}
      submit={() => {
        if (to === at || editor.apply({ type: 'moveSheet', sheet: editor.sheet, to })) {
          close();
          editor.focusGrid();
        }
      }}
    >
      <RibbonField label="Move before">
        <Select value={to} onChange={(e) => setTo(Number(e.currentTarget.value))}>
          {editor.sheets.map((s, i) => (
            <option key={s.id} value={i}>
              {s.name}
            </option>
          ))}
        </Select>
      </RibbonField>
    </RibbonDialog>
  );
}

export function formatEntries(editor: Editor): MenuEntry[] {
  const { sheet } = editor;
  const { last } = editor.selection;
  const { layout } = editor.view;
  const hiddenRows = layout.rows.some((r) => r.hidden);
  const hiddenColumns = layout.columns.some((c) => c.hidden);
  const hiddenSheets = editor.sheets.filter((s) => s.hidden);
  const visible = editor.sheets.filter((s) => !s.hidden);
  const showAll = (axis: 'row' | 'col') => {
    const lines = axis === 'row' ? layout.rows : layout.columns;
    // The hidden runs that touch the selection, or are next to it, are shown with it.
    const [low, high] =
      axis === 'row' ? [last.startRow - 1, last.endRow + 1] : [last.startCol - 1, last.endCol + 1];
    const hidden = lines
      .filter((l) => l.hidden)
      .map((l) => ('row' in l ? [l.row, l.end ?? l.row] : [l.col, l.end ?? l.col]))
      .filter(([first = 0, end = 0]) => first <= high && end >= low)
      .flat();
    const [start, end] =
      axis === 'row' ? [last.startRow, last.endRow] : [last.startCol, last.endCol];
    const from = Math.min(start, ...hidden);
    const to = Math.max(end, ...hidden);
    editor.apply({
      type: axis === 'row' ? 'showRows' : 'showColumns',
      sheet,
      start: from,
      end: to,
    });
  };
  return [
    { type: 'heading', label: 'Cell Size' },
    {
      label: 'Row Height...',
      disabled: !may(editor, 'formatRows'),
      icon: 'row-height',
      run: () => openDialog(editor, (close) => <SizeDialog axis="row" close={close} />),
    },
    {
      label: 'Auto Fit Row Height',
      disabled: !may(editor, 'formatRows'),
      icon: 'autofit-row',
      run: () => autoFit(editor, 'row'),
    },
    {
      label: 'Column Width...',
      disabled: !may(editor, 'formatColumns'),
      icon: 'column-width',
      run: () => openDialog(editor, (close) => <SizeDialog axis="col" close={close} />),
    },
    {
      label: 'Auto Fit Column Width',
      disabled: !may(editor, 'formatColumns'),
      icon: 'autofit-column',
      run: () => autoFit(editor, 'col'),
    },
    { type: 'divider' },
    { type: 'heading', label: 'Visibility' },
    {
      label: 'Hide & Unhide',
      submenu: () => [
        {
          label: 'Hide Rows',
          disabled: !may(editor, 'formatRows'),
          run: () =>
            editor.apply({ type: 'hideRows', sheet, start: last.startRow, end: last.endRow }),
        },
        {
          label: 'Hide Columns',
          disabled: !may(editor, 'formatColumns'),
          run: () =>
            editor.apply({ type: 'hideColumns', sheet, start: last.startCol, end: last.endCol }),
        },
        {
          label: 'Hide Sheet',
          disabled: editor.workbook.structureProtected() || visible.length <= 1,
          run: () => editor.apply({ type: 'hideSheet', sheet }),
        },
        { type: 'divider' },
        {
          label: 'Unhide Rows',
          disabled: !may(editor, 'formatRows') || !hiddenRows,
          run: () => showAll('row'),
        },
        {
          label: 'Unhide Columns',
          disabled: !may(editor, 'formatColumns') || !hiddenColumns,
          run: () => showAll('col'),
        },
        {
          label: 'Unhide Sheet',
          disabled: editor.workbook.structureProtected() || hiddenSheets.length === 0,
          submenu: () =>
            hiddenSheets.map((s) => ({
              label: s.name,
              run: () => {
                if (editor.apply({ type: 'showSheet', sheet: s.id })) editor.openSheet(s.id);
              },
            })),
        },
      ],
    },
    { type: 'divider' },
    { type: 'heading', label: 'Organize Sheets' },
    {
      label: 'Rename Sheet...',
      disabled: editor.workbook.structureProtected(),
      run: () => renameActiveSheet(editor),
    },
    {
      label: 'Reorder Sheet...',
      disabled: editor.workbook.structureProtected() || editor.sheets.length <= 1,
      run: () => openDialog(editor, (close) => <ReorderDialog close={close} />),
    },
    {
      label: 'Copy Sheet',
      icon: 'copy',
      run: () => {
        copySheet(editor.workbook.copySheet(sheet));
        editor.focusGrid();
      },
    },
    {
      label: 'Paste Sheet',
      icon: 'paste',
      disabled: editor.workbook.structureProtected() || copiedSheet() === undefined,
      run: () => {
        const copied = copiedSheet();
        if (copied !== undefined)
          editor.apply({ type: 'pasteSheet', id: crypto.randomUUID(), snapshot: copied });
      },
    },
    {
      label: 'Tab Color',
      disabled: editor.workbook.structureProtected(),
      icon: 'tab-color',
      submenu: () =>
        colorEntries({
          scope: editor,
          value: editor.sheets.find((s) => s.id === sheet)?.color ?? undefined,
          none: 'No Fill',
          onPick: (color) => {
            editor.apply({ type: 'setSheetColor', sheet, color });
            editor.focusGrid();
          },
        }),
    },
    { type: 'divider' },
    { label: 'Format Cells', icon: 'format-cells-pane', run: () => openFormatCells(editor) },
  ];
}

// ─── Editing ─────────────────────────────────────────────────────────────────────────────────

const OPERATORS = { ADD: '+', MINUS: '-', MULTIPLY: '*', DIVIDE: '/' } as const;

/**
 * AutoSum and its menu: starts a formula in the active cell with the function, around the run of
 * numbers above it (or left of it), as Excel proposes; Add, Minus, Multiply and Divide join those
 * cells with the operator.
 */
export function autoSum(editor: Editor, name: string) {
  const { active } = editor.selection;
  const { last } = editor.selection;
  const { sheet } = editor;
  if (name === 'SUM' && (last.endRow > last.startRow || last.endCol > last.startCol)) {
    const { rowCount, columnCount } = editor.view.layout;
    const ops: Op[] = [];
    if (last.startRow === last.endRow && last.endCol + 1 < columnCount) {
      ops.push({
        type: 'setCell',
        sheet,
        row: last.startRow,
        col: last.endCol + 1,
        input: `=SUM(${addressOf(last, 'cell')})`,
      });
    } else if (last.endRow + 1 < rowCount) {
      for (let col = last.startCol; col <= last.endCol; col++) {
        const input = addressOf({ ...last, startCol: col, endCol: col }, 'cell');
        ops.push({ type: 'setCell', sheet, row: last.endRow + 1, col, input: `=SUM(${input})` });
      }
    }
    if (ops.length) {
      if (editor.apply(ops)) {
        const first = ops[0];
        if (first?.type === 'setCell')
          editor.goToCell.current?.({ row: first.row, col: first.col });
      }
      editor.focusGrid();
      return;
    }
  }
  const range = editor.workbook.autoSumRange(editor.sheet, active) ?? undefined;
  const initial =
    (editor.view.data
      ? editor.view.data.get(active.row, active.col)
      : editor.view.cells.find((c) => c.row === active.row && c.col === active.col)
    )?.input ?? '';
  let text: string;
  if (name in OPERATORS) {
    const op = OPERATORS[name as keyof typeof OPERATORS];
    const refs: string[] = [];
    if (range !== undefined)
      for (let row = range.startRow; row <= range.endRow; row++)
        for (let col = range.startCol; col <= range.endCol; col++)
          refs.push(addressOf({ startRow: row, endRow: row, startCol: col, endCol: col }, 'cell'));
    text = `=${refs.join(op)}`;
  } else {
    text = `=${name}(${range === undefined ? '' : addressOf(range, 'cell')})`;
  }
  const caret = name in OPERATORS ? text.length : text.length - 1;
  editor.edit.set({
    text,
    origin: { sheet: editor.sheet, row: active.row, col: active.col },
    initial,
    caret,
    place: 'cell',
    ...(name === 'SUM' ? { autoSum: true } : {}),
    pointing:
      range === undefined || name in OPERATORS
        ? undefined
        : {
            start: text.indexOf('(') + 1,
            end: caret,
            anchor: { row: range.startRow, col: range.startCol },
            focus: { row: range.endRow, col: range.endCol },
            kind: 'cell',
          },
    placeCaret: true,
  });
  editor.focusGrid();
}

export function autoSumEntries(editor: Editor): MenuEntry[] {
  const item = (label: string, name: string, shortcut?: string): MenuEntry => ({
    label,
    ...(name === 'SUM' ? { icon: 'autosum' } : {}),
    ...(shortcut === undefined ? {} : { shortcut }),
    run: () => autoSum(editor, name),
  });
  return [
    item('Sum', 'SUM', 'alt+='),
    item('Average', 'AVERAGE'),
    item('Count Numbers', 'COUNT'),
    item('Max', 'MAX'),
    item('Min', 'MIN'),
    item('Add', 'ADD'),
    item('Minus', 'MINUS'),
    item('Multiply', 'MULTIPLY'),
    item('Divide', 'DIVIDE'),
    { type: 'divider' },
    {
      label: 'More Functions...',
      icon: 'more-functions',
      run: () => openPanel(editor, 'function'),
    },
  ];
}

export function sortFilterEntries(editor: Editor): MenuEntry[] {
  const { filter } = sheetFilter(editor);
  const { sheet } = editor;
  return [
    { type: 'heading', label: 'Sort & Filter' },
    {
      label: 'Sort Ascending',
      disabled: !may(editor, 'sort') || !selectionEditable(editor),
      icon: 'sort-ascending',
      run: () => quickSort(editor, true),
    },
    {
      label: 'Sort Descending',
      disabled: !may(editor, 'sort') || !selectionEditable(editor),
      icon: 'sort-descending',
      run: () => quickSort(editor, false),
    },
    {
      label: 'Custom Sort',
      disabled: !may(editor, 'sort') || !selectionEditable(editor),
      icon: 'custom-sort',
      run: () => openCustomSort(editor),
    },
    { type: 'divider' },
    {
      label: filter === null ? 'Create Filter' : 'Filter',
      disabled: protectedSheet(editor),
      icon: 'filter',
      shortcut: 'mod+shift+l',
      checked: filter !== null,
      run: () => {
        toggleFilter(editor);
        editor.focusGrid();
      },
    },
    {
      label: 'Clear',
      icon: 'clear-filter',
      disabled: !may(editor, 'useAutoFilter') || filter === null,
      run: () => editor.apply({ type: 'clearFilterCriteria', sheet }),
    },
    {
      label: 'Reapply',
      icon: 'reapply-filter',
      disabled: !may(editor, 'useAutoFilter') || filter === null,
      run: () => editor.apply({ type: 'reapplyFilter', sheet }),
    },
  ];
}

/** The names defined in the workbook that a Go To can reach from the open sheet. */
export function reachableNames(editor: Editor) {
  // The workbook's names, and the open sheet's own (`scope`); `sheet` is only where a name's
  // unqualified references are.
  return editor.workbook
    .definedNames()
    .filter((n) => n.scope === undefined || n.scope === editor.sheet);
}

/** The range a reference (A1, B2:D5, =Sheet1!$A$1) or a defined name is, on the open sheet. */
export function rangeOf(editor: Editor, typed: string): Range | undefined {
  const name = reachableNames(editor).find(
    (n) => n.name.toLowerCase() === typed.trim().toLowerCase(),
  );
  const reference = (name?.refersTo ?? typed)
    .trim()
    .replace(/^=/, '')
    .replace(/^.*!/, '')
    .replaceAll('$', '');
  const { rowCount, columnCount } = editor.view.layout;
  return parseSelection(reference, rowCount, columnCount);
}

/** Selects a range and scrolls it into view, as Go To and the Name box's list do. */
export function goToRange(editor: Editor, range: Range) {
  const at = { row: range.startRow, col: range.startCol };
  editor.goToCell.current?.(at);
  editor.setSelection({ active: at, prior: [], last: range });
  editor.focusGrid();
}

export { openGoTo };

export function findEntries(editor: Editor): MenuEntry[] {
  return [
    { type: 'heading', label: 'Find & Select' },
    { label: 'Find', icon: 'find', shortcut: 'mod+f', run: () => openPanel(editor, 'find') },
    { label: 'Replace', icon: 'replace', run: () => openPanel(editor, 'replace') },
    { label: 'Go to', icon: 'go-to', shortcut: 'mod+g', run: () => openGoTo(editor) },
  ];
}

export function clearEntries(editor: Editor): MenuEntry[] {
  const { sheet, ranges } = editor;
  const clear = (mode: ClearMode) => () => {
    editor.apply({ type: 'clearSelection', sheet, ranges, mode });
    editor.focusGrid();
  };
  const includes = ({ row, col }: { row: number; col: number }) =>
    ranges.some((range) => contains(range, row, col));
  const hyperlinks = clearedLinks(editor, ranges, true);
  return [
    {
      label: 'Clear All',
      disabled:
        !may(editor, 'editObjects') || !may(editor, 'formatCells') || !selectionEditable(editor),
      icon: 'clear-all',
      run: clear('all'),
    },
    {
      label: 'Clear Formats',
      disabled: !may(editor, 'formatCells'),
      icon: 'clear-formats',
      run: clear('formats'),
    },
    {
      label: 'Clear Contents',
      disabled: !selectionEditable(editor),
      icon: 'clear-contents',
      run: clear('contents'),
    },
    {
      label: 'Clear Comments',
      icon: 'clear-comments',
      disabled: !may(editor, 'editObjects') || !editor.workbook.comments(sheet).some(includes),
      run: clear('comments'),
    },
    {
      label: 'Clear Notes',
      icon: 'clear-comments',
      disabled: !may(editor, 'editObjects') || !editor.workbook.notes(sheet).some(includes),
      run: clear('notes'),
    },
    { type: 'divider' },
    {
      label: 'Remove Hyperlinks',
      icon: 'clear-hyperlinks',
      disabled: hyperlinks.length === 0,
      run: () => {
        editor.apply(hyperlinks);
        editor.focusGrid();
      },
    },
  ];
}
