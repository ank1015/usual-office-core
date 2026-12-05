// What toolbar controls do to the selection, shared by them all.

import type { CellFormat, FormatPatch, Op } from '@usual-office/core/sheets';

import type { Editor } from '../editor.tsx';

/** The active cell's format: what the toolbar shows as on (Bold pressed, the font's name). */
export function activeFormat(editor: Editor): CellFormat {
  const { row, col } = editor.selection.active;
  return editor.view.formats.at(row, col) ?? {};
}

/** Sets format attributes on every range of the selection, as one change. */
export function formatSelection(editor: Editor, format: FormatPatch): boolean {
  const ops: Op[] = editor.ranges.map((range) => ({
    type: 'setFormat',
    sheet: editor.sheet,
    range,
    format,
  }));
  const done = editor.apply(ops);
  editor.focusGrid();
  return done;
}

/** Applies operations made for each range of the selection, as one change. */
export function eachRange(
  editor: Editor,
  make: (range: Editor['ranges'][number]) => Op[],
): boolean {
  const done = editor.apply(editor.ranges.flatMap(make));
  editor.focusGrid();
  return done;
}
