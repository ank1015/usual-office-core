// A sheet's blocks of data, for describe(): cells next to each other (sides or corners), apart
// from the rest by an empty row or column, as the rectangles around them.

import type { CellView, Range } from '@usual-office/core';

/** The most blocks a sheet's description gives. */
export const MAX_BLOCKS = 20;

const key = (row: number, col: number) => `${row},${col}`;

/** Whether two rectangles overlap or touch: one block, what is between them in it. */
const touch = (a: Range, b: Range) =>
  a.startRow <= b.endRow + 1 &&
  b.startRow <= a.endRow + 1 &&
  a.startCol <= b.endCol + 1 &&
  b.startCol <= a.endCol + 1;

/** The rectangles around groups of filled cells that touch, top to bottom, left to right. */
export function blocksOf(cells: readonly CellView[]): Range[] {
  const filled = new Map<string, CellView>();
  for (const cell of cells) if (cell.input !== '') filled.set(key(cell.row, cell.col), cell);
  const seen = new Set<string>();
  let boxes: Range[] = [];
  for (const cell of filled.values()) {
    const start = key(cell.row, cell.col);
    if (seen.has(start)) continue;
    seen.add(start);
    const box = { startRow: cell.row, startCol: cell.col, endRow: cell.row, endCol: cell.col };
    const stack = [cell];
    while (stack.length > 0) {
      const at = stack.pop();
      if (at === undefined) break;
      box.startRow = Math.min(box.startRow, at.row);
      box.endRow = Math.max(box.endRow, at.row);
      box.startCol = Math.min(box.startCol, at.col);
      box.endCol = Math.max(box.endCol, at.col);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const k = key(at.row + dr, at.col + dc);
          const next = filled.get(k);
          if (next !== undefined && !seen.has(k)) {
            seen.add(k);
            stack.push(next);
          }
        }
      }
    }
    boxes.push(box);
  }
  let merged = true;
  while (merged) {
    merged = false;
    const out: Range[] = [];
    for (const box of boxes) {
      const other = out.find((o) => touch(o, box));
      if (other === undefined) {
        out.push({ ...box });
        continue;
      }
      other.startRow = Math.min(other.startRow, box.startRow);
      other.startCol = Math.min(other.startCol, box.startCol);
      other.endRow = Math.max(other.endRow, box.endRow);
      other.endCol = Math.max(other.endCol, box.endCol);
      merged = true;
    }
    boxes = out;
  }
  return boxes.toSorted((a, b) => a.startRow - b.startRow || a.startCol - b.startCol);
}
