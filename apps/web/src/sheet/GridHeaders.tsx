// The row and column headers of one part of the grid, with the handles that resize them and
// the boundaries that show hidden ones again.

import { type Range, toA1 } from '@usual-office/core/sheets';
import type { PointerEvent } from 'react';

import { useSheetFilter } from './filter/sheetFilter.ts';
import type { GridAxis, HiddenRun } from './gridGeometry.ts';
import type { Dimension } from './gridSelection.ts';
import type { PaneColumn, PaneRow } from './GridWindow.tsx';
import type { GridResize } from './useGridResize.ts';

type Shared = {
  axis: GridAxis;
  ranges: Range[];
  resize: GridResize;
  onFit: (axis: Dimension, index: number) => void;
  onShow: (axis: Dimension, run: HiddenRun) => void;
  /** Where this part's 0 is, in view pixels along the axis. */
  origin: number;
  /** Where this part is cut off (the frozen ones'), so that its last handle ends before it,
   * clear of the frozen divider. */
  end?: number;
};

/** A hidden run's double line goes on the boundary where it is, between the shown ones beside it. */
function hiddenBoundaries<T extends { index: number; size: number }>(
  axis: GridAxis,
  items: T[],
  at: (item: T) => number,
) {
  const found: { run: HiddenRun; at: number }[] = [];
  if (axis.hidden.length === 0) return found;
  for (const item of items) {
    const before = item.index > 0 && axis.isHidden(item.index - 1);
    if (before) {
      const run = axis.hidden.find((r) => r.end === item.index - 1);
      if (run) found.push({ run, at: at(item) });
    }
    const after = axis.hidden.find((r) => r.start === item.index + 1 && r.end === axis.count - 1);
    if (after) found.push({ run: after, at: at(item) + item.size });
  }
  return found;
}

function names(run: HiddenRun, name: (index: number) => string, one: string, many: string) {
  return run.start === run.end
    ? `Show ${one} ${name(run.start)}`
    : `Show ${many} ${name(run.start)} to ${name(run.end)}`;
}

const columnName = (index: number) => toA1(0, index).slice(0, -1);

/** Keeps a press on a header control from selecting, or from taking the keyboard. */
function own(e: PointerEvent) {
  e.stopPropagation();
  e.preventDefault();
}

export function ColumnHeaders({
  axis,
  items,
  ranges,
  resize,
  onFit,
  onShow,
  origin,
  end = Infinity,
}: Shared & { items: PaneColumn[] }) {
  const dragging = resize.resizing?.axis === 'col' ? resize.resizing.index : undefined;
  const filter = useSheetFilter().filter?.range;
  return (
    <>
      {items.map(({ index, left, size, label }) => (
        <div
          key={index}
          role="columnheader"
          aria-colindex={index + 2}
          className="grid-header grid-column-header"
          data-on={ranges.some((r) => r.startCol <= index && index <= r.endCol)}
          data-filter={filter !== undefined && filter.startCol <= index && index <= filter.endCol}
          style={{ left, width: size }}
        >
          {label}
        </div>
      ))}
      {items.map(({ index, left, size, label }) => (
        <div
          key={`resize-${index}`}
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize column ${label}`}
          className="grid-resize grid-resize-col"
          data-dragging={dragging === index}
          style={{ left: Math.min(left + size - 5, end - 8) }}
          onPointerDown={(e) => resize.start(e, 'col', index, origin + left, size)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onFit('col', index);
          }}
        />
      ))}
      {hiddenBoundaries(axis, items, (item) => item.left).map(({ run, at }) => (
        <button
          key={`show-${run.start}`}
          type="button"
          className="grid-unhide grid-unhide-col"
          aria-label={names(run, columnName, 'column', 'columns')}
          style={{ left: at - 4 }}
          onPointerDown={own}
          onClick={(e) => {
            if (e.detail === 0) onShow('col', run);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onShow('col', run);
          }}
        />
      ))}
    </>
  );
}

export function RowHeaders({
  axis,
  items,
  ranges,
  resize,
  onFit,
  onShow,
  origin,
  end = Infinity,
}: Shared & { items: PaneRow[] }) {
  const dragging = resize.resizing?.axis === 'row' ? resize.resizing.index : undefined;
  const filter = useSheetFilter().filter?.range;
  return (
    <div className="grid-row-headers">
      {items.map(({ index: row, top, size: height }) => (
        <div
          key={row}
          role="row"
          aria-rowindex={row + 2}
          className="grid-header-row"
          style={{ top, height }}
        >
          <div
            role="rowheader"
            aria-colindex={1}
            className="grid-header grid-row-header"
            data-on={ranges.some((r) => r.startRow <= row && row <= r.endRow)}
            data-filter={filter !== undefined && filter.startRow <= row && row <= filter.endRow}
            // Six and seven digits fit the header's width a size smaller.
            style={{ fontSize: row + 1 >= 1_000_000 ? 10 : row + 1 >= 100_000 ? 11 : undefined }}
          >
            {row + 1}
          </div>
        </div>
      ))}
      {items.map(({ index, top, size }) => (
        <div
          key={`resize-${index}`}
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize row ${index + 1}`}
          className="grid-resize grid-resize-row"
          data-dragging={dragging === index}
          style={{ top: Math.min(top + size - 4, end - 8) }}
          onPointerDown={(e) => resize.start(e, 'row', index, origin + top, size)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onFit('row', index);
          }}
        />
      ))}
      {hiddenBoundaries(axis, items, (item) => item.top).map(({ run, at }) => (
        <button
          key={`show-${run.start}`}
          type="button"
          className="grid-unhide grid-unhide-row"
          aria-label={names(run, (i) => String(i + 1), 'row', 'rows')}
          style={{ top: at - 4 }}
          onPointerDown={own}
          onClick={(e) => {
            if (e.detail === 0) onShow('row', run);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onShow('row', run);
          }}
        />
      ))}
    </div>
  );
}
