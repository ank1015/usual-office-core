// The outline beside the headers, as Excel draws it when rows or columns are grouped: left of
// the row headers (above the column headers) a bar per level along each group's lines, a −
// button on its summary line (the one after it) that hides the group, + once hidden, and the
// level buttons 1, 2… in the corner that show the outline down to that level. The grid keeps
// its place: the frame only adds the strips around it.

import type { DataAxis, OutlineGroup } from '@usual-office/core/sheets';
import { type ReactNode, useMemo } from 'react';

import { useEditor } from '../editor.tsx';
import { columnName } from '../filter/sheetFilter.ts';
import { COLUMN_HEADER, type GridAxis, ROW_HEADER } from '../gridGeometry.ts';
import './outline.css';

/** Each level's width (height, for columns) in the strip. */
const LEVEL = 16;
const BOX = 13;

type Placed = OutlineGroup & { depth: number };

/** The groups of an axis with their depth (1 outermost), in order. */
export function withDepths(groups: readonly OutlineGroup[], axis: DataAxis): Placed[] {
  const ordered = groups
    .filter((g) => g.axis === axis)
    .toSorted((a, b) => a.start - b.start || b.end - a.end);
  const open: number[] = [];
  return ordered.map((group) => {
    while (open.length > 0 && (open.at(-1) ?? 0) < group.start) open.pop();
    open.push(group.end);
    return { ...group, depth: open.length };
  });
}

type View = { x: { logical: number }; y: { logical: number } };

type Props = {
  rows: GridAxis;
  cols: GridAxis;
  view: View;
  zoom: number;
  frozenRows: number;
  frozenColumns: number;
  children: ReactNode;
};

function readOutlineGroups(
  workbook: ReturnType<typeof useEditor>['workbook'],
  sheet: string,
  _outlinesVersion: number,
) {
  return workbook.outlineGroups(sheet);
}

export function OutlineFrame({
  rows,
  cols,
  view,
  zoom,
  frozenRows,
  frozenColumns,
  children,
}: Props) {
  const editor = useEditor();
  const { workbook, sheet, parts } = editor;
  const outlinesVersion = parts.outlines;
  const groups = useMemo(
    () => readOutlineGroups(workbook, sheet, outlinesVersion),
    [workbook, sheet, outlinesVersion],
  );
  const { rowGroups, colGroups, rowDepth, colDepth } = useMemo(() => {
    const rGroups = withDepths(groups, 'rows');
    const cGroups = withDepths(groups, 'columns');
    return {
      rowGroups: rGroups,
      colGroups: cGroups,
      rowDepth: Math.max(0, ...rGroups.map((g) => g.depth)),
      colDepth: Math.max(0, ...cGroups.map((g) => g.depth)),
    };
  }, [groups]);
  const rowWidth = rowDepth === 0 ? 0 : (rowDepth + 1) * LEVEL + 4;
  const colHeight = colDepth === 0 ? 0 : (colDepth + 1) * LEVEL + 4;

  const setCollapsed = (group: OutlineGroup, collapsed: boolean) => {
    editor.apply({ type: 'setOutlineCollapsed', sheet: editor.sheet, id: group.id, collapsed });
    editor.focusGrid();
  };
  const setLevel = (axis: DataAxis, level: number) => {
    editor.apply({ type: 'setOutlineLevel', sheet: editor.sheet, axis, level });
    editor.focusGrid();
  };

  return (
    <div
      className="outline-frame"
      style={{ gridTemplateColumns: `${rowWidth}px 1fr`, gridTemplateRows: `${colHeight}px 1fr` }}
      data-columns={colDepth > 0 || undefined}
    >
      {children}
      {rowDepth > 0 ? (
        <Strip
          axis="rows"
          line={rows}
          header={COLUMN_HEADER}
          scroll={view.y.logical}
          frozen={frozenRows}
          zoom={zoom}
          groups={rowGroups}
          depth={rowDepth}
          setCollapsed={setCollapsed}
          setLevel={setLevel}
        />
      ) : null}
      {colDepth > 0 ? (
        <Strip
          axis="columns"
          line={cols}
          header={ROW_HEADER}
          scroll={view.x.logical}
          frozen={frozenColumns}
          zoom={zoom}
          groups={colGroups}
          depth={colDepth}
          setCollapsed={setCollapsed}
          setLevel={setLevel}
        />
      ) : null}
    </div>
  );
}

/** A box along a line (`along`, `size`) and across the strip (`across`, `thick`). */
function placed(rows: boolean, along: number, size: number, across: number, thick: number) {
  return rows
    ? { top: along, height: size, left: across, width: thick }
    : { left: along, width: size, top: across, height: thick };
}

function Strip({
  axis,
  line,
  header,
  scroll,
  frozen,
  zoom,
  groups,
  depth,
  setCollapsed,
  setLevel,
}: {
  axis: DataAxis;
  line: GridAxis;
  header: number;
  scroll: number;
  frozen: number;
  zoom: number;
  groups: Placed[];
  depth: number;
  setCollapsed: (group: OutlineGroup, collapsed: boolean) => void;
  setLevel: (axis: DataAxis, level: number) => void;
}) {
  const rows = axis === 'rows';
  const frozenEnd = header + line.offset(frozen);
  /** Where a line starts in the strip, in screen pixels; undefined when scrolled out of view. */
  const at = (index: number) => {
    const shown =
      index < frozen ? header + line.offset(index) : header + line.offset(index) - scroll;
    if (index >= frozen && shown < frozenEnd) return undefined;
    return shown * zoom;
  };
  const name = (index: number) => (rows ? String(index + 1) : columnName(index));
  const kind = rows ? 'rows' : 'columns';
  // The level buttons, along the header band.
  const levels = Array.from({ length: depth + 1 }, (_, i) => i + 1);
  return (
    <div className={`outline-strip outline-${axis}`} role="group" aria-label={`Outline of ${kind}`}>
      <div
        className="outline-levels"
        style={rows ? { height: header * zoom } : { width: header * zoom }}
      >
        {levels.map((level) => (
          <button
            key={level}
            type="button"
            className="outline-box outline-level"
            aria-label={`${rows ? 'Row' : 'Column'} level ${level}`}
            data-tip={`Level ${level}`}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => setLevel(axis, level)}
          >
            {level}
          </button>
        ))}
      </div>
      {groups.map((group) => {
        const across = (group.depth - 1) * LEVEL + LEVEL / 2;
        const summary = Math.min(group.end + 1, line.count - 1);
        const boxAt = at(summary);
        const boxSize = line.size(summary) * zoom;
        const start = at(group.start);
        const end = at(group.end + 1);
        const label = `${group.start === group.end ? name(group.start) : `${name(group.start)} to ${name(group.end)}`}`;
        return (
          <div key={group.id}>
            {!group.collapsed && start !== undefined && end !== undefined && end > start ? (
              <>
                <span
                  className="outline-line"
                  aria-hidden="true"
                  style={placed(rows, start + 2, Math.max(0, end - start - 2), across, 1)}
                />
                <span
                  className="outline-line"
                  aria-hidden="true"
                  style={placed(rows, start + 2, 1, across, 6)}
                />
              </>
            ) : null}
            {boxAt === undefined || boxSize === 0 ? null : (
              <button
                type="button"
                className="outline-box outline-toggle"
                aria-label={`${group.collapsed ? 'Show Detail' : 'Hide Detail'} ${kind} ${label}`}
                aria-expanded={!group.collapsed}
                style={placed(
                  rows,
                  boxAt + Math.max(0, (boxSize - BOX) / 2),
                  BOX,
                  across - (BOX - 1) / 2,
                  BOX,
                )}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => setCollapsed(group, !group.collapsed)}
              >
                {group.collapsed ? '+' : '−'}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
