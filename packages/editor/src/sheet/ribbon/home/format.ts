// What Home's format controls do to the selection, and their shortcuts: shared by the ribbon,
// the Format Cells pane and the keyboard.

import {
  type CellView,
  changeDecimals,
  type FormatPatch,
  homeNumberFormat,
  type NumberFormat,
  type NumberFormatKind,
} from '@usual-office/core/sheets';

import { DEFAULT_FONT_SIZE } from '../../cellStyle.ts';
import { type Editor } from '../../editor.tsx';
import type { Shortcut } from '../../shortcuts.ts';
import { activeFormat, formatSelection } from '../../toolbar/actions.ts';
import { IS_MAC } from '../../../editor/ribbon/menu.tsx';

export { activeFormat, formatSelection, eachRange } from '../../toolbar/actions.ts';

/** Excel's font size list, which Grow Font and Shrink Font step through. */
export const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 26, 28, 36, 48, 72];
export const MIN_SIZE = 1;
export const MAX_SIZE = 400;
/** Past the list, Grow and Shrink step by ten, as Excel's do. */
const STEP_PAST_LIST = 10;

/** A list of font sizes and the largest one may type: Excel's, or Word's (`doc/fontSize.ts`). */
export type SizeScale = { sizes: readonly number[]; max: number };
const EXCEL_SIZES: SizeScale = { sizes: SIZES, max: MAX_SIZE };

/** The size after `size`, going up or down: the next in the list, then on by tens. */
export function stepSize(size: number, direction: 1 | -1, scale = EXCEL_SIZES): number {
  const { sizes, max } = scale;
  const first = sizes[0] ?? MIN_SIZE;
  const last = sizes.at(-1) ?? max;
  if (direction === 1) {
    if (size < first) return Math.min(first, Math.floor(size) + 1);
    const next = sizes.find((s) => s > size);
    if (next !== undefined) return next;
    return Math.min(max, (Math.floor(size / STEP_PAST_LIST) + 1) * STEP_PAST_LIST);
  }
  if (size <= first) return Math.max(MIN_SIZE, Math.ceil(size) - 1);
  if (size > last) return Math.max(last, (Math.ceil(size / STEP_PAST_LIST) - 1) * STEP_PAST_LIST);
  return sizes.findLast((s) => s < size) ?? first;
}

/** A size a person typed, when it is one: a number of points from 1 to the scale's largest. */
export function parseSize(text: string, scale = EXCEL_SIZES): number | undefined {
  const trimmed = text.trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(trimmed)) return undefined;
  const size = Number(trimmed);
  return size >= MIN_SIZE && size <= scale.max ? size : undefined;
}

/**
 * Sets format attributes on the selection, or on the edited cell alone while a cell is being
 * edited (the shortcuts work then, on that cell), as one change.
 */
export function setFormat(editor: Editor, format: FormatPatch, editing = false) {
  if (!editing) {
    formatSelection(editor, format);
    return;
  }
  const { row, col } = editor.selection.active;
  const range = { startRow: row, startCol: col, endRow: row, endCol: col };
  editor.apply({ type: 'setFormat', sheet: editor.sheet, range, format });
  editor.focusGrid();
}

type Toggle = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'doubleUnderline';

/** As Excel: on everywhere when the active cell lacks it, otherwise off everywhere. */
export function toggle(editor: Editor, attribute: Toggle, editing = false) {
  const on = activeFormat(editor)[attribute] === true;
  const patch: FormatPatch = { [attribute]: on ? null : true };
  // One underline at a time.
  if (!on && attribute === 'underline') patch.doubleUnderline = null;
  if (!on && attribute === 'doubleUnderline') patch.underline = null;
  setFormat(editor, patch, editing);
}

export function activeSize(editor: Editor) {
  return activeFormat(editor).fontSize ?? DEFAULT_FONT_SIZE;
}

/** Grow Font (1) and Shrink Font (−1). */
export function stepFont(editor: Editor, direction: 1 | -1, editing = false) {
  const size = activeSize(editor);
  const next = stepSize(size, direction);
  if (next !== size) setFormat(editor, { fontSize: next }, editing);
  else editor.focusGrid();
}

/**
 * A shortcut for the selection, and the same keys while a cell is edited, for that cell: the
 * registry runs the first that applies, so the one without `whileEditing` comes first.
 */
function onSelectionOrEditedCell(
  command: string,
  label: string,
  keys: string[],
  run: (editor: Editor, editing: boolean) => void,
): Shortcut[] {
  return [
    { command, label, keys, run: (editor) => run(editor, false) },
    { command, label, keys, run: (editor) => run(editor, true), whileEditing: true },
  ];
}

export const textShortcuts: Shortcut[] = [
  ...onSelectionOrEditedCell('home.bold', 'Bold', ['mod+b'], (e, editing) =>
    toggle(e, 'bold', editing),
  ),
  ...onSelectionOrEditedCell('home.italic', 'Italic', ['mod+i'], (e, editing) =>
    toggle(e, 'italic', editing),
  ),
  ...onSelectionOrEditedCell('home.underline', 'Underline', ['mod+u'], (e, editing) =>
    toggle(e, 'underline', editing),
  ),
  // Alt+Shift+5 gives `%` (or `5`, on some layouts); a Mac's is ⌘+Shift+X.
  ...onSelectionOrEditedCell(
    'home.strikethrough',
    'Strikethrough',
    ['mod+5', 'alt+shift+%', 'alt+shift+5', ...(IS_MAC ? ['mod+shift+x'] : [])],
    (e, editing) => toggle(e, 'strikethrough', editing),
  ),
  // With Shift, `.` and `,` are `>` and `<` on most layouts.
  ...onSelectionOrEditedCell(
    'home.grow-font-size',
    'Grow Font Size',
    ['mod+shift+>', 'mod+shift+.'],
    (e, editing) => stepFont(e, 1, editing),
  ),
  ...onSelectionOrEditedCell(
    'home.shrink-font-size',
    'Shrink Font Size',
    ['mod+shift+<', 'mod+shift+,'],
    (e, editing) => stepFont(e, -1, editing),
  ),
];

export const alignShortcuts: Shortcut[] = (
  [
    // Not L: Ctrl+Shift+L is Excel's Filter (`filterShortcuts`).
    ['e', 'center', 'home.center', 'Center'],
    ['r', 'right', 'home.align-right', 'Align Right'],
  ] as const
).map(([key, value, command, label]) => ({
  command,
  label,
  keys: `mod+shift+${key}`,
  run: (editor) => formatSelection(editor, { horizontalAlign: value }),
}));

/** The active cell, when it has an input. */
export function activeCell(editor: Editor): CellView | undefined {
  const { row, col } = editor.selection.active;
  return editor.view.data
    ? editor.view.data.get(row, col)
    : editor.view.cells.find((c) => c.row === row && c.col === col);
}

export function setKind(editor: Editor, kind: NumberFormatKind) {
  formatSelection(editor, { numberFormat: { kind } });
}

/** Increase Decimal (`more`) and Decrease Decimal. */
export function changePlaces(editor: Editor, more: boolean) {
  const next = changeDecimals(activeFormat(editor).numberFormat, activeCell(editor)?.value, more);
  if (next === undefined) editor.focusGrid();
  else formatSelection(editor, { numberFormat: next });
}

// The number shortcuts, kept from before. With Shift, the key is the digit's symbol on a US
// keyboard.
export const numberShortcuts: Shortcut[] = (
  [
    ['1', '!', 'number', 'Number'],
    ['2', '@', 'time', 'Time'],
    ['3', '#', 'date', 'Date'],
    ['4', '$', 'currency', 'Currency'],
    ['5', '%', 'percent', 'Percentage'],
    ['6', '^', 'scientific', 'Scientific'],
  ] as const
).map(([digit, symbol, kind, name]) => ({
  command: `home.apply-${name.toLowerCase()}-format`,
  label: `Apply ${name} Format`,
  keys: [`mod+shift+${digit}`, `mod+shift+${symbol}`],
  run: (editor) => setKind(editor, kind),
}));

/** The Number Format box's choices, as Excel lists them, with what each sets. */
export const NUMBER_FORMATS: { name: string; icon: string; format: () => NumberFormat | null }[] = [
  { name: 'General', icon: 'nf-general', format: () => null },
  { name: 'Number', icon: 'nf-number', format: () => ({ kind: 'number' }) },
  { name: 'Currency', icon: 'nf-currency', format: () => ({ kind: 'currency' }) },
  { name: 'Accounting', icon: 'nf-accounting', format: () => ({ kind: 'accounting' }) },
  { name: 'Short Date', icon: 'nf-short-date', format: () => homeNumberFormat('shortDate') },
  { name: 'Long Date', icon: 'nf-long-date', format: () => homeNumberFormat('longDate') },
  { name: 'Time', icon: 'nf-time', format: () => ({ kind: 'time' }) },
  { name: 'Comma', icon: 'nf-comma', format: () => homeNumberFormat('comma') },
  { name: 'Percentage', icon: 'nf-percent', format: () => ({ kind: 'percent' }) },
  { name: 'Fraction', icon: 'nf-fraction', format: () => homeNumberFormat('fraction') },
  { name: 'Scientific', icon: 'nf-scientific', format: () => ({ kind: 'scientific' }) },
  { name: 'Text', icon: 'nf-text', format: () => ({ kind: 'text' }) },
];

const sameFormat = (a: NumberFormat | null, b: NumberFormat | undefined) =>
  JSON.stringify(a ?? undefined) === JSON.stringify(b);

/** What the Number Format box shows for a cell's format: Excel's name for it. */
export function numberFormatName(format: NumberFormat | undefined): string {
  if (format === undefined || format.kind === 'automatic') return 'General';
  const exact = NUMBER_FORMATS.find((f) => sameFormat(f.format(), format));
  if (exact !== undefined) return exact.name;
  switch (format.kind) {
    case 'number':
      return 'Number';
    case 'percent':
      return 'Percentage';
    case 'scientific':
      return 'Scientific';
    case 'accounting':
    case 'financial':
      return 'Accounting';
    case 'currency':
    case 'currencyRounded':
      return 'Currency';
    case 'date':
      return format.pattern === 'd-mmm' ? 'Custom' : 'Date';
    case 'dateTime':
      return 'Date';
    case 'time':
    case 'duration':
      return 'Time';
    case 'text':
      return 'Text';
    default:
      return 'Custom';
  }
}
