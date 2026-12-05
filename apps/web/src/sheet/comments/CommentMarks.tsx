// The small orange triangle in the top-right corner of each cell with an open comment thread,
// drawn by the pane that holds the cell (a merged cell's, at the merged area's corner).

import { toA1 } from '@usual-office/core/sheets';

import { useEditor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import type { PaneColumn, PaneRow } from '../GridWindow.tsx';
import { cellArea } from '../gridSelection.ts';
import { threadsOf } from './threads.ts';
import './comments.css';

export function CommentMarks({
  cols,
  rowItems,
  colItems,
}: {
  cols: GridAxis;
  rowItems: PaneRow[];
  colItems: PaneColumn[];
}) {
  const editor = useEditor();
  const threads = threadsOf(editor).filter((t) => !t.resolved);
  if (threads.length === 0) return null;
  const rowsHere = new Map(rowItems.map((r) => [r.index, r]));
  const colsHere = new Map(colItems.map((c) => [c.index, c]));
  return threads.map((thread) => {
    const area = cellArea(editor.view.merges, thread);
    const row = rowsHere.get(area.startRow);
    const corner = cols.shown(area.endCol, -1);
    const col = corner === undefined || corner < area.startCol ? undefined : colsHere.get(corner);
    if (row === undefined || col === undefined) return null;
    return (
      <div
        key={thread.id}
        role="img"
        aria-label={`Comment in ${toA1(thread.row, thread.col)}`}
        className="comment-mark"
        style={{ top: row.top, left: col.left + col.size }}
      />
    );
  });
}
