// While a formula is edited, the cells its references name are outlined in the grid, each in its
// reference's colour (the same as in the text), as Sheets does. The reference being pointed at
// is dashed. A table reference outlines the part of the table it names.

import type { CellRef } from '@usual-office/core/sheets';
import { type PointerEvent, useRef, useSyncExternalStore } from 'react';

import { useEditor } from '../editor.tsx';
import type { GridAxis } from '../gridGeometry.ts';
import type { useGridViewport } from '../useGridViewport.ts';
import { refContext } from './formulaTables.ts';
import {
  type Area,
  isFormula,
  type Reference,
  referenceColors,
  references,
  resizeReference,
  tokenize,
} from './tokens.ts';

/** How far past the shown cells an outline may reach: its far sides are then out of sight. */
const MARGIN = 8;
const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type Corner = (typeof CORNERS)[number];
type Drag = {
  pointer: number;
  ref: Reference;
  start: CellRef;
  text: string;
  corner?: Corner | undefined;
};

export function FormulaRanges({
  rows,
  cols,
  view,
  hit,
  headingWidth,
  headingHeight,
}: {
  rows: GridAxis;
  cols: GridAxis;
  view: ReturnType<typeof useGridViewport>['view'];
  hit: (x: number, y: number) => CellRef | undefined;
  headingWidth: number;
  headingHeight: number;
}) {
  const editor = useEditor();
  const session = useSyncExternalStore(editor.edit.subscribe, editor.edit.get);
  const drag = useRef<Drag>(undefined);
  if (session === undefined || !isFormula(session.text)) return null;
  const shown = editor.sheets.find((s) => s.id === editor.sheet)?.name.toLowerCase();
  const refs = references(tokenize(session.text), refContext(editor));
  const colors = referenceColors(refs);
  const { x, y } = view;

  function start(e: PointerEvent<HTMLSpanElement>, ref: Reference, corner?: Corner) {
    const cell = hit(e.clientX, e.clientY);
    const live = editor.edit.get();
    if (cell === undefined || live === undefined || e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, ref, start: cell, text: live.text, corner };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    e.stopPropagation();
    const cell = hit(e.clientX, e.clientY);
    if (cell === undefined) return;
    const { ref, corner, start: origin } = d;
    const from = ref.area;
    const area: Area = { ...from };
    const kind = ref.parts[0]?.kind;
    if (corner === undefined) {
      const dr = Math.max(
        -from.startRow,
        Math.min(rows.count - 1 - from.endRow, cell.row - origin.row),
      );
      const dc = Math.max(
        -from.startCol,
        Math.min(cols.count - 1 - from.endCol, cell.col - origin.col),
      );
      if (kind !== 'col') {
        area.startRow += dr;
        area.endRow += dr;
      }
      if (kind !== 'row') {
        area.startCol += dc;
        area.endCol += dc;
      }
    } else {
      if (kind !== 'col') area[corner.startsWith('n') ? 'startRow' : 'endRow'] = cell.row;
      if (kind !== 'row') area[corner.endsWith('w') ? 'startCol' : 'endCol'] = cell.col;
    }
    const address = resizeReference(ref, from, area);
    const text = d.text.slice(0, ref.start) + address + d.text.slice(ref.end);
    if (text !== editor.edit.get()?.text) {
      editor.edit.update({
        text,
        caret: ref.start + address.length,
        pointing: undefined,
        placeCaret: true,
      });
    }
  }

  function end(e: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointer !== e.pointerId) return;
    e.stopPropagation();
    drag.current = undefined;
    editor.focusGrid();
  }

  return refs.map((ref, i) => {
    const here =
      ref.sheet === undefined
        ? session.origin.sheet === editor.sheet
        : ref.sheet.toLowerCase() === shown;
    if (!here || ref.area.startRow >= rows.count || ref.area.startCol >= cols.count) return null;
    const left = headingWidth + cols.offset(ref.area.startCol) + x.native - x.logical;
    const right =
      headingWidth + cols.offset(Math.min(ref.area.endCol + 1, cols.count)) + x.native - x.logical;
    const top = headingHeight + rows.offset(ref.area.startRow) + y.native - y.logical;
    const bottom =
      headingHeight + rows.offset(Math.min(ref.area.endRow + 1, rows.count)) + y.native - y.logical;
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
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        style={{
          left: l,
          top: t,
          width: r - l + 1,
          height: b - t + 1,
          borderColor: color,
          color,
          backgroundColor: `color-mix(in srgb, ${color} 8%, transparent)`,
        }}
      >
        {ref.parts.length > 0 && !pointed ? (
          <>
            {['n', 's', 'e', 'w'].map((edge) => (
              <span
                key={edge}
                className={`formula-range-edge ${edge}`}
                onPointerDown={(e) => start(e, ref)}
              />
            ))}
            {CORNERS.map((corner) => (
              <span
                key={corner}
                className={`formula-range-handle ${corner}`}
                data-corner={corner}
                onPointerDown={(e) => start(e, ref, corner)}
              />
            ))}
          </>
        ) : null}
      </div>
    );
  });
}
