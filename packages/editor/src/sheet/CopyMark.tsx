// The dashed, moving border around the cells copied or cut, until Escape, an edit, or the paste
// of a cut (`clipboard.ts` says when).

import { useSyncExternalStore } from 'react';

import { markOf, snapshot, subscribe } from './clipboard.ts';
import { useEditor } from './editor.tsx';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from './gridGeometry.ts';
import type { useGridViewport } from './useGridViewport.ts';

/** How far past the shown cells the marker may reach: its far sides are then out of sight. */
const MARGIN = 8;

export function CopyMark({
  rows,
  cols,
  view,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
}) {
  const editor = useEditor();
  const clipboard = useSyncExternalStore(subscribe, snapshot);
  const range = markOf(clipboard, editor);
  if (range === undefined) return null;
  const { x, y } = view;
  const left = ROW_HEADER + cols.offset(range.startCol) + x.native - x.logical;
  const right = ROW_HEADER + cols.offset(range.endCol + 1) + x.native - x.logical;
  const top = COLUMN_HEADER + rows.offset(range.startRow) + y.native - y.logical;
  const bottom = COLUMN_HEADER + rows.offset(range.endRow + 1) + y.native - y.logical;
  // Kept to what is shown: a whole column is taller than a browser draws an element.
  const l = Math.max(left - 1, x.native - MARGIN);
  const r = Math.min(right, x.native + x.size + MARGIN);
  const t = Math.max(top - 1, y.native - MARGIN);
  const b = Math.min(bottom, y.native + y.size + MARGIN);
  if (r <= l || b <= t) return null;
  return (
    <div
      className={clipboard.copied?.cut ? 'copy-mark cut-mark' : 'copy-mark'}
      role="img"
      aria-label="Copied cells"
      style={{ left: l, top: t, width: r - l + 1, height: b - t + 1 }}
    >
      <span className="copy-mark-edge copy-mark-top" aria-hidden="true" />
      <span className="copy-mark-edge copy-mark-bottom" aria-hidden="true" />
      <span className="copy-mark-edge copy-mark-left" aria-hidden="true" />
      <span className="copy-mark-edge copy-mark-right" aria-hidden="true" />
    </div>
  );
}
