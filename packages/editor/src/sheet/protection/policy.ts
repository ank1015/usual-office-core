import type { AllowedAction, Protection, Range, CellRef } from '@usual-office/core/sheets';
import { SHEET_ROWS, SHEET_COLUMNS } from '../sheetData.ts';
import type { Editor } from '../editor.tsx';

export const ACTIONS: Record<AllowedAction, string> = {
  selectLockedCells: 'Select locked cells',
  selectUnlockedCells: 'Select unlocked cells',
  formatCells: 'Format cells',
  formatColumns: 'Format columns',
  formatRows: 'Format rows',
  insertColumns: 'Insert columns',
  insertRows: 'Insert rows',
  insertHyperlinks: 'Insert hyperlinks',
  deleteColumns: 'Delete columns',
  deleteRows: 'Delete rows',
  sort: 'Sort',
  useAutoFilter: 'Use AutoFilter',
  usePivotTable: 'Use PivotTable and PivotChart',
  editObjects: 'Edit objects (like charts and shapes)',
  editScenarios: 'Edit scenarios (What-If Analysis)',
};
export const DEFAULT_POLICY = {
  enabled: false,
  allowed: ['selectLockedCells', 'selectUnlockedCells'],
} satisfies Protection;
export function resolvedPolicy(policy?: Protection) {
  return { ...DEFAULT_POLICY, ...policy, allowed: policy?.allowed ?? DEFAULT_POLICY.allowed };
}
export function sheetPolicy(editor: Editor) {
  return resolvedPolicy(editor.sheets.find((s) => s.id === editor.sheet)?.protection);
}
export function protectedSheet(editor: Editor) {
  return sheetPolicy(editor).enabled && !editor.workbook.protectionPaused(editor.sheet);
}
export function intersects(a: Range, b: Range) {
  return (
    a.startRow <= b.endRow &&
    b.startRow <= a.endRow &&
    a.startCol <= b.endCol &&
    b.startCol <= a.endCol
  );
}

export function may(editor: Editor, action: AllowedAction) {
  return !protectedSheet(editor) || sheetPolicy(editor).allowed.includes(action);
}

/** Find the next selectable address without scanning across millions of locked cells. */
export function selectableLine(
  areas: Range[],
  row: number,
  col: number,
  axis: 'row' | 'col',
  direction: number,
  unlocked: boolean,
) {
  const spans = areas
    .filter((r) =>
      axis === 'row' ? r.startCol <= col && col <= r.endCol : r.startRow <= row && row <= r.endRow,
    )
    .map((r) =>
      axis === 'row' ? ([r.startRow, r.endRow] as const) : ([r.startCol, r.endCol] as const),
    );
  let pos = axis === 'row' ? row : col;
  if (unlocked) {
    if (!spans.some(([lo, hi]) => lo <= pos && pos <= hi)) {
      const starts = spans
        .map(([lo, hi]) => (direction > 0 ? lo : hi))
        .filter((value) => (direction > 0 ? value >= pos : value <= pos));
      if (!starts.length) return;
      pos = starts.reduce((a, b) => (direction > 0 ? Math.min(a, b) : Math.max(a, b)));
    }
  } else {
    spans.sort((a, b) => (direction > 0 ? a[0] - b[0] : b[1] - a[1]));
    for (const [lo, hi] of spans) if (lo <= pos && pos <= hi) pos = direction > 0 ? hi + 1 : lo - 1;
  }
  return pos;
}

export function selectionEditable(editor: Editor) {
  return (
    !protectedSheet(editor) ||
    editor.ranges.every((range) => editor.workbook.editableRange(editor.sheet, range))
  );
}
export function mayDeleteLines(editor: Editor, axis: 'row' | 'col') {
  if (!protectedSheet(editor)) return true;
  return (
    may(editor, axis === 'row' ? 'deleteRows' : 'deleteColumns') &&
    editor.ranges.every((range) =>
      editor.workbook.editableRange(
        editor.sheet,
        axis === 'row'
          ? { ...range, startCol: 0, endCol: SHEET_COLUMNS - 1 }
          : { ...range, startRow: 0, endRow: SHEET_ROWS - 1 },
      ),
    )
  );
}

/** First selectable cell when a new policy makes the current selection unavailable. */
export function firstSelectable(
  areas: Range[],
  locked: boolean,
  unlocked: boolean,
): CellRef | undefined {
  if (locked && unlocked) return { row: 0, col: 0 };
  if (unlocked) {
    let first: CellRef | undefined;
    for (const a of areas)
      if (!first || a.startRow < first.row || (a.startRow === first.row && a.startCol < first.col))
        first = { row: a.startRow, col: a.startCol };
    return first;
  }
  if (locked) {
    // Coverage can shrink only on the first row after an unlocked rectangle.
    const rows = new Set([0, ...areas.map((r) => r.endRow + 1)]);
    for (const row of [...rows].toSorted((a, b) => a - b)) {
      if (row >= SHEET_ROWS) break;
      const col = selectableLine(areas, row, 0, 'col', 1, false);
      if (col !== undefined && col < SHEET_COLUMNS) return { row, col };
    }
  }
}
