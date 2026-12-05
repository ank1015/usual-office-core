// While a formula is edited, the cells its references name are outlined in the grid, each in its
// reference's colour (the same as in the text), as Sheets does. The reference being pointed at
// is dashed. A table reference outlines the part of the table it names.

import { useSyncExternalStore } from 'react';

import { useEditor } from '../editor.tsx';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { refContext } from './formulaTables.ts';
import { isFormula, referenceColors, references, tokenize } from './tokens.ts';

/** How far past the shown cells an outline may reach: its far sides are then out of sight. */
const MARGIN = 8;

export function FormulaRanges({
  rows,
  cols,
  view,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
}) {
  const editor = useEditor();
  const session = useSyncExternalStore(editor.edit.subscribe, editor.edit.get);
  if (session === undefined || !isFormula(session.text)) return null;
  const shown = editor.sheets.find((s) => s.id === editor.sheet)?.name.toLowerCase();
  const refs = references(tokenize(session.text), refContext(editor));
  const colors = referenceColors(refs);
  const { x, y } = view;
  return refs.map((ref, i) => {
    const here =
      ref.sheet === undefined
        ? session.origin.sheet === editor.sheet
        : ref.sheet.toLowerCase() === shown;
    if (!here || ref.area.startRow >= rows.count || ref.area.startCol >= cols.count) return null;
    const left = ROW_HEADER + cols.offset(ref.area.startCol) + x.native - x.logical;
    const right =
      ROW_HEADER + cols.offset(Math.min(ref.area.endCol + 1, cols.count)) + x.native - x.logical;
    const top = COLUMN_HEADER + rows.offset(ref.area.startRow) + y.native - y.logical;
    const bottom =
      COLUMN_HEADER + rows.offset(Math.min(ref.area.endRow + 1, rows.count)) + y.native - y.logical;
    // Kept to what is shown: a whole column is taller than a browser draws an element.
    const l = Math.max(left - 1, x.native - MARGIN);
    const r = Math.min(right, x.native + x.size + MARGIN);
    const t = Math.max(top - 1, y.native - MARGIN);
    const b = Math.min(bottom, y.native + y.size + MARGIN);
    if (r <= l || b <= t) return null;
    const color = colors[i] ?? '';
    const pointed = session.pointing?.start === ref.start && session.pointing.end === ref.end;
    return (
      <div
        key={ref.start}
        className={pointed ? 'formula-range pointed' : 'formula-range'}
        role="img"
        aria-label={`Reference ${ref.text}`}
        style={{
          left: l,
          top: t,
          width: r - l + 1,
          height: b - t + 1,
          borderColor: color,
          backgroundColor: `color-mix(in srgb, ${color} 8%, transparent)`,
        }}
      />
    );
  });
}
