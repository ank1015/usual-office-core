// The corner triangle of each cell with a comment thread,
// drawn by the pane that holds the cell (a merged cell's, at the merged area's corner).

import { toA1 } from '@usual-office/core/sheets';
import { memo } from 'react';

import { useEditor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import type { PaneColumn, PaneRow } from '../GridWindow.tsx';
import { cellArea } from '../gridSelection.ts';
import { threadsOf } from './threads.ts';
import '../../ui/comments.css';
import './comments.css';

export const CommentMarks = memo(function CommentMarks({
  cols,
  rowItems,
  colItems,
}: {
  cols: GridAxis;
  rowItems: PaneRow[];
  colItems: PaneColumn[];
}) {
  const editor = useEditor();
  const threads = threadsOf(editor);
  if (threads.length === 0) return null;
  const rowsHere = new Map(rowItems.map((r) => [r.index, r]));
  const colsHere = new Map(colItems.map((c) => [c.index, c]));
  // When a cell has more than one thread, its active threads take precedence.
  const markers = new Map<string, (typeof threads)[number]>();
  for (const thread of threads) {
    const address = toA1(thread.row, thread.col);
    if (!markers.has(address) || !thread.resolved) markers.set(address, thread);
  }
  return Array.from(markers, ([address, thread]) => {
    const area = cellArea(editor.view.merges, thread);
    const row = rowsHere.get(area.startRow);
    const corner = cols.shown(area.endCol, -1);
    const col = corner === undefined || corner < area.startCol ? undefined : colsHere.get(corner);
    if (row === undefined || col === undefined) return null;
    return (
      <div
        key={address}
        role="img"
        aria-label={`Comment in ${address}`}
        className="comment-mark"
        data-resolved={thread.resolved || undefined}
        style={{ top: row.top, left: col.left + col.size }}
      />
    );
  });
});
