import type { CellView } from '@usual-office/core/sheets';

export {
  type Action,
  MOST_RECENT,
  normalize,
  rankActions,
  scoreAction,
  withRecent,
} from '../../editor/ribbon/commandSearch.ts';

export type CellMatch = {
  sheet: string;
  sheetName: string;
  row: number;
  col: number;
  /** What the cell shows, and where in it the match is. */
  text: string;
  start: number;
  length: number;
};

/**
 * The cells of the sheets that show what was typed (ignoring case), sheet by sheet, row by row:
 * at most `most`, and how many there are in all (counted up to `count`).
 */
export function findCells(
  sheets: { id: string; name: string; cells: () => Pick<CellView, 'row' | 'col' | 'display'>[] }[],
  query: string,
  most: number,
  count = 1000,
): { matches: CellMatch[]; total: number } {
  const typed = query.trim().toLowerCase();
  const matches: CellMatch[] = [];
  let total = 0;
  if (typed === '') return { matches, total };
  for (const sheet of sheets) {
    const cells = sheet.cells().toSorted((a, b) => a.row - b.row || a.col - b.col);
    for (const cell of cells) {
      const start = cell.display.toLowerCase().indexOf(typed);
      if (start === -1) continue;
      total++;
      if (matches.length < most)
        matches.push({
          sheet: sheet.id,
          sheetName: sheet.name,
          row: cell.row,
          col: cell.col,
          text: cell.display,
          start,
          length: typed.length,
        });
      if (total >= count) return { matches, total };
    }
  }
  return { matches, total };
}
