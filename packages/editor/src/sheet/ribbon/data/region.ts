// What the Data tab's commands work on, as Excel finds it: the selection when it is more than
// one cell, else the data around the active cell (its current region); and whether that
// range's first row looks like a header.

import { type CellView, type Range, toA1 } from '@usual-office/core/sheets';

import { cellKey, type Editor } from '../../editor.tsx';
import { columnName, dataRegion } from '../../filter/sheetFilter.ts';
import { clipWholeToUsed } from '../../sheetData.ts';

/**
 * A range, its whole columns (rows) cut at the sheet's used end, as Excel's data commands read
 * them; with nothing used in them, their first cell.
 */
export function usedPart(editor: Editor, range: Range): Range {
  return (
    clipWholeToUsed(range, editor.view.used) ?? {
      ...range,
      endRow: range.startRow,
      endCol: range.startCol,
    }
  );
}

/** The selection (whole columns to the used end), or, when it is one cell, the data around it. */
export function currentRegion(editor: Editor): Range {
  const { last, active } = editor.selection;
  if (last.startRow !== last.endRow || last.startCol !== last.endCol) return usedPart(editor, last);
  return dataRegion(editor.view.cells, active);
}

export function rangeText(range: Range): string {
  const from = toA1(range.startRow, range.startCol);
  const to = toA1(range.endRow, range.endCol);
  return from === to ? from : `${from}:${to}`;
}

const one = (row: number, col: number) => `$${columnName(col)}$${row + 1}`;

/** `$A$1:$B$4`, as Excel writes a picked range in a dialog. */
export function absoluteText(range: Range): string {
  const from = one(range.startRow, range.startCol);
  return range.startRow === range.endRow && range.startCol === range.endCol
    ? from
    : `${from}:${one(range.endRow, range.endCol)}`;
}

function cellsByPlace(cells: CellView[]) {
  return new Map(cells.map((c) => [cellKey(c.row, c.col), c]));
}

/**
 * Excel's guess that a range has headers: its first row has text in every filled cell, and the
 * row under it differs, by holding something other than text or by not being bold where the
 * first row is.
 */
export function guessHeaders(editor: Editor, range: Range): boolean {
  if (range.endRow <= range.startRow) return false;
  const cells = cellsByPlace(editor.view.cells);
  let firstFilled = false;
  let differs = false;
  // The first row's cells, from the sheet's: a whole row has 16,384.
  for (const top of editor.view.cells) {
    const col = top.col;
    if (top.row !== range.startRow || col < range.startCol || col > range.endCol) continue;
    const next = cells.get(cellKey(range.startRow + 1, col));
    if (top.input === '') continue;
    firstFilled = true;
    if (top.value.type !== 'text') return false;
    if (next !== undefined && next.input !== '' && next.value.type !== 'text') differs = true;
    const topBold = editor.view.formats.at(range.startRow, col)?.bold === true;
    const nextBold = editor.view.formats.at(range.startRow + 1, col)?.bold === true;
    if (topBold && !nextBold) differs = true;
  }
  return firstFilled && differs;
}

/** A column's (or row's) name in the sort and duplicates dialogs: its header, or "Column B". */
export function lineName(
  editor: Editor,
  range: Range,
  axis: 'rows' | 'columns',
  index: number,
  headers: boolean,
): string {
  if (headers) {
    const at = axis === 'rows' ? cellKey(range.startRow, index) : cellKey(index, range.startCol);
    const text = cellsByPlace(editor.view.cells).get(at)?.display;
    if (text !== undefined && text !== '') return text;
  }
  return axis === 'rows' ? `Column ${columnName(index)}` : `Row ${index + 1}`;
}
