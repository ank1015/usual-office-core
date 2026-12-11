// The small red triangle in the top-right corner of each cell with a note, drawn by the pane that
// holds the cell (a merged cell's, at the merged area's corner), as `CommentMarks` draws threads'.

import { toA1 } from '@usual-office/core/sheets';
import { memo } from 'react';

import { useEditor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import type { PaneColumn, PaneRow } from '../GridWindow.tsx';
import { cellArea } from '../gridSelection.ts';
import { notesOf } from './notes.ts';
import './notes.css';

export const NoteMarks = memo(function NoteMarks({
  cols,
  rowItems,
  colItems,
}: {
  cols: GridAxis;
  rowItems: PaneRow[];
  colItems: PaneColumn[];
}) {
  const editor = useEditor();
  const notes = notesOf(editor);
  if (notes.length === 0) return null;
  const rowsHere = new Map(rowItems.map((r) => [r.index, r]));
  const colsHere = new Map(colItems.map((c) => [c.index, c]));
  return notes.map((note) => {
    const area = cellArea(editor.view.merges, note);
    const row = rowsHere.get(area.startRow);
    const corner = cols.shown(area.endCol, -1);
    const col = corner === undefined || corner < area.startCol ? undefined : colsHere.get(corner);
    if (row === undefined || col === undefined) return null;
    return (
      <div
        key={`${note.row}:${note.col}`}
        role="img"
        aria-label={`Note in ${toA1(note.row, note.col)}`}
        className="note-mark"
        style={{ top: row.top, left: col.left + col.size }}
      />
    );
  });
});
