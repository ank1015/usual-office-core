// A sheet's selection in A1 notation, as presence sends it (presence/presence.ts), and back.

import { CoreError, type CellRef, fromA1, type Range, toA1 } from '@usual-office/core/sheets';

/** A range as `B3`, or `A1:C4`. */
export function rangeA1(range: Range): string {
  const first = toA1(range.startRow, range.startCol);
  return range.startRow === range.endRow && range.startCol === range.endCol
    ? first
    : `${first}:${toA1(range.endRow, range.endCol)}`;
}

/** A cell as `B3`. */
export function cellA1(cell: CellRef): string {
  return toA1(cell.row, cell.col);
}

/** The range `B3` or `A1:C4` names, or none when it names none. */
export function parseRangeA1(text: string): Range | undefined {
  const [a, b = a, ...rest] = text.split(':');
  if (a === undefined || b === undefined || rest.length > 0) return undefined;
  try {
    const from = fromA1(a);
    const to = fromA1(b);
    return {
      startRow: Math.min(from.row, to.row),
      startCol: Math.min(from.col, to.col),
      endRow: Math.max(from.row, to.row),
      endCol: Math.max(from.col, to.col),
    };
  } catch (error) {
    if (error instanceof CoreError) return undefined;
    throw error;
  }
}

/** The ranges of a peer's selection that name cells, the active cell's last. */
export function peerRanges(ranges: readonly string[]): Range[] {
  return ranges.flatMap((r) => parseRangeA1(r) ?? []);
}
