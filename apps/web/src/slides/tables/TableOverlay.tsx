// Over each table on the slide (SLIDES-TABLE-006): a click in a cell edits its text, a drag
// across cells selects them (drawn translucent blue), the selected table's inner borders resize
// its columns and rows, and the strips just above and left of it select a column or a row
// (a grip over the one pointed at, an orange bar over the selected ones) or, at the circles on
// their edges, insert one there.
import type { DisplayList, ObjectView, Op } from '@usual-office/core/slides';
import { type PointerEvent, useRef, useState } from 'react';

import { run } from '../commands.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { plainText } from '../textEdit.ts';
import { hitText, paragraphAt, textItemOf, toItem, wordAt } from '../textGeometry.ts';
import { type SlidesView, useView } from '../view.ts';
import {
  cellAt,
  cellBoxes,
  editCell,
  insertAtEdge,
  setCellRange,
  slideBox,
  tableBounds,
  tableOf,
  useCellRange,
} from './tables.ts';

/** Room at a table's edge left to the object (dragging there moves the table). */
const EDGE = 5;
/** The strips above and left of a selected table, in screen px: their distance from it and
 * their depth (PowerPoint's, measured at 78%). */
const STRIP_GAP = 6;
const STRIP = 15;

type Drag =
  | { kind: 'cells'; table: string; from: [number, number]; to: [number, number]; moved: boolean }
  | {
      kind: 'border';
      table: string;
      axis: 'column' | 'row';
      index: number;
      start: number;
      at: number;
    };

function focusStage(e: PointerEvent) {
  (e.currentTarget as HTMLElement).closest<HTMLElement>('.sl-overlay')?.focus({
    preventScroll: true,
  });
}

export function TableOverlay({
  book,
  view,
  list,
  objects,
  z,
}: {
  book: SlidesBook;
  view: SlidesView;
  list: DisplayList | undefined;
  objects: readonly ObjectView[];
  z: number;
}) {
  const drawing = useView(view, (s) => s.drawing);
  const selected = useView(view, (s) => s.objects);
  const range = useCellRange(view);
  const [drag, setDrag] = useState<Drag>();
  const [hover, setHover] = useState<{ table: string; axis: 'column' | 'row'; index: number }>();
  const live = useRef<Drag>(undefined);
  const clicks = useRef({ at: 0, count: 0 });
  const set = (d: Drag | undefined) => {
    live.current = d;
    setDrag(d);
  };
  const tables = objects.filter((o) => o.kind === 'table' && !o.hidden);
  if (!tables.length) return null;

  const point = (e: PointerEvent) => {
    const r = (e.currentTarget as HTMLElement).closest('.sl-slide')?.getBoundingClientRect();
    return r ? { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z } : { x: 0, y: 0 };
  };

  function down(e: PointerEvent<HTMLDivElement>, table: string) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusStage(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    const cell = cellAt(cellBoxes(list, table), p);
    if (!cell) return;
    const now = e.timeStamp;
    const count = now - clicks.current.at < 450 ? clicks.current.count + 1 : 1;
    clicks.current = { at: now, count };
    const item = textItemOf(list, cell.name);
    const text = plainText(book, cell.name);
    const at = item ? hitText(item, toItem(item, p)) : text.length;
    const current = view.state.editing;
    if (e.shiftKey && current && current.id === cell.name) {
      editCell(view, cell.name, current.anchor, at);
    } else if (count === 2) {
      const [a, b] = wordAt(text, at);
      editCell(view, cell.name, a, b);
    } else if (count >= 3) {
      const [a, b] = paragraphAt(text, at);
      editCell(view, cell.name, a, b);
    } else {
      book.seal();
      editCell(view, cell.name, at);
    }
    set({
      kind: 'cells',
      table,
      from: [cell.row, cell.column],
      to: [cell.row, cell.column],
      moved: false,
    });
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = live.current;
    if (!d) return;
    const p = point(e);
    if (d.kind === 'border') {
      set({ ...d, at: d.axis === 'column' ? p.x : p.y });
      return;
    }
    const cell = cellAt(cellBoxes(list, d.table), p);
    if (!cell) return;
    const to: [number, number] = [cell.row, cell.column];
    if (to[0] === d.to[0] && to[1] === d.to[1]) {
      // Within the first cell: the text's selection follows.
      const current = view.state.editing;
      if (!d.moved && current) {
        const item = textItemOf(list, current.id);
        if (item) editCell(view, current.id, current.anchor, hitText(item, toItem(item, p)));
      }
      return;
    }
    const moved = true;
    set({ ...d, to, moved });
    book.seal();
    view.set({ editing: undefined, objects: [d.table] });
    setCellRange(view, { table: d.table, from: d.from, to });
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    move(e);
    const d = live.current;
    set(undefined);
    if (d?.kind !== 'border') return;
    const t = tableOf(book, d.table);
    if (!t) return;
    const by = Math.round(d.at - d.start);
    if (!by) return;
    const ops: Op[] = [];
    if (d.axis === 'column') {
      const [id, width] = t.columns[d.index] ?? [];
      const next = t.columns[d.index + 1];
      if (!id || width === undefined) return;
      const grown = Math.max(8, width + by);
      ops.push({ type: 'setColumnWidth', table: t.id, column: id, width: grown });
      if (next) {
        const shrunk = Math.max(8, next[1] - (grown - width));
        ops.push({ type: 'setColumnWidth', table: t.id, column: next[0], width: shrunk });
      }
    } else {
      const boxes = cellBoxes(list, d.table).filter((b) => b.row === d.index && b.rowSpan === 1);
      const shown = boxes[0] ? slideBox(boxes[0]).height : (t.rows[d.index]?.[1] ?? 40);
      const row = t.rows[d.index]?.[0];
      if (!row) return;
      ops.push({ type: 'setRowHeight', table: t.id, row, height: Math.max(8, shown + by) });
    }
    book.seal();
    run(book, ops);
    book.seal();
  }

  function borderDown(
    e: PointerEvent<HTMLDivElement>,
    table: string,
    axis: 'column' | 'row',
    index: number,
    start: number,
  ) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusStage(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    set({ kind: 'border', table, axis, index, start, at: start });
  }

  function pick(e: PointerEvent<HTMLDivElement>, table: string, row?: number, column?: number) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    focusStage(e);
    const t = tableOf(book, table);
    if (!t) return;
    const lastRow = t.rows.length - 1;
    const lastColumn = t.columns.length - 1;
    view.set({ editing: undefined, objects: [table], focus: 'slide' });
    setCellRange(
      view,
      row === undefined
        ? { table, from: [0, column ?? 0], to: [lastRow, column ?? 0] }
        : { table, from: [row, 0], to: [row, lastColumn] },
    );
  }

  const handlers = { onPointerMove: move, onPointerUp: up, onPointerCancel: () => set(undefined) };
  const px = (v: number) => v * z;
  return (
    <div className="sl-tables" data-off={drawing ? '' : undefined}>
      {tables.map((o) => {
        const boxes = cellBoxes(list, o.id);
        const outline = tableBounds(boxes);
        if (!outline) return null;
        const isSelected = selected.length === 1 && selected[0] === o.id;
        const shownRange = range?.table === o.id ? range : undefined;
        const t = shownRange || isSelected ? tableOf(book, o.id) : null;
        const highlighted = shownRange
          ? boxes.filter((b) => {
              const [r0, r1] = [
                Math.min(shownRange.from[0], shownRange.to[0]),
                Math.max(shownRange.from[0], shownRange.to[0]),
              ];
              const [c0, c1] = [
                Math.min(shownRange.from[1], shownRange.to[1]),
                Math.max(shownRange.from[1], shownRange.to[1]),
              ];
              return b.row >= r0 && b.row <= r1 && b.column >= c0 && b.column <= c1;
            })
          : [];
        // Inner column borders, and every row's bottom border.
        const columnEdges: { index: number; x: number }[] = [];
        const rowEdges: { index: number; y: number }[] = [];
        if (isSelected && t) {
          let x = outline.x;
          t.columns.forEach(([, w], i) => {
            x += w;
            if (i < t.columns.length - 1) columnEdges.push({ index: i, x });
          });
          for (let r = 0; r < t.rows.length; r++) {
            const b = boxes.find((c) => c.row + c.rowSpan - 1 === r);
            if (b) {
              const s = slideBox(b);
              rowEdges.push({ index: r, y: s.y + s.height });
            }
          }
        }
        return (
          <div key={o.id}>
            <div
              className="sl-table-cells"
              data-table={o.id}
              style={{
                left: px(outline.x) + EDGE,
                top: px(outline.y) + EDGE,
                width: Math.max(0, px(outline.width) - EDGE * 2),
                height: Math.max(0, px(outline.height) - EDGE * 2),
              }}
              onPointerDown={(e) => down(e, o.id)}
              {...handlers}
            />
            {highlighted.map((b) => {
              const s = slideBox(b);
              return (
                <div
                  key={b.name}
                  className="sl-cell-selected"
                  data-cell={b.name}
                  style={{ left: px(s.x), top: px(s.y), width: px(s.width), height: px(s.height) }}
                />
              );
            })}
            {columnEdges.map(({ index, x }) => (
              <div
                key={'c' + index}
                className="sl-table-border sl-table-border-column"
                data-column-border={index}
                style={{ left: px(x) - 3, top: px(outline.y), height: px(outline.height) }}
                onPointerDown={(e) => borderDown(e, o.id, 'column', index, x)}
                {...handlers}
              />
            ))}
            {rowEdges.map(({ index, y }) => (
              <div
                key={'r' + index}
                className="sl-table-border sl-table-border-row"
                data-row-border={index}
                style={{ top: px(y) - 3, left: px(outline.x), width: px(outline.width) }}
                onPointerDown={(e) => borderDown(e, o.id, 'row', index, y)}
                {...handlers}
              />
            ))}
            {isSelected && t
              ? (['column', 'row'] as const).flatMap((axis) =>
                  strips(t, outline, axis, rowEdges).map(({ index, at, size }) => {
                    const picked = whole(shownRange, t, axis, index);
                    const pointed =
                      hover?.table === o.id && hover.axis === axis && hover.index === index;
                    const column = axis === 'column';
                    return (
                      <div
                        key={axis + index}
                        className={`sl-table-pick sl-table-pick-${axis}`}
                        aria-label={column ? 'Select Column' : 'Select Row'}
                        data-picked={picked ? '' : undefined}
                        data-pointed={pointed ? '' : undefined}
                        style={
                          column
                            ? {
                                left: px(at),
                                top: px(outline.y) - STRIP_GAP - STRIP,
                                width: px(size),
                                height: STRIP,
                              }
                            : {
                                top: px(at),
                                left: px(outline.x) - STRIP_GAP - STRIP,
                                height: px(size),
                                width: STRIP,
                              }
                        }
                        onPointerEnter={() => setHover({ table: o.id, axis, index })}
                        onPointerLeave={() => setHover(undefined)}
                        onPointerDown={(e) =>
                          column ? pick(e, o.id, undefined, index) : pick(e, o.id, index)
                        }
                      >
                        {pointed
                          ? [index, index + 1].map((edge) => (
                              <button
                                key={edge}
                                type="button"
                                className="sl-table-insert"
                                aria-label={column ? 'Insert Column' : 'Insert Row'}
                                style={
                                  column
                                    ? { left: edge === index ? 0 : '100%' }
                                    : { top: edge === index ? 0 : '100%' }
                                }
                                onPointerDown={(e) => {
                                  if (e.button !== 0) return;
                                  e.stopPropagation();
                                  e.preventDefault();
                                  focusStage(e);
                                  setHover(undefined);
                                  book.seal();
                                  insertAtEdge(book, view, o.id, axis, edge);
                                }}
                              >
                                <span
                                  className="sl-table-insert-line"
                                  style={
                                    column
                                      ? { height: px(outline.height) + STRIP_GAP + STRIP / 2 }
                                      : { width: px(outline.width) + STRIP_GAP + STRIP / 2 }
                                  }
                                />
                              </button>
                            ))
                          : null}
                      </div>
                    );
                  }),
                )
              : null}
            {drag?.kind === 'border' && drag.table === o.id ? (
              <div
                className="sl-table-guide"
                style={
                  drag.axis === 'column'
                    ? {
                        left: px(drag.at),
                        top: px(outline.y),
                        height: px(outline.height),
                        width: 0,
                      }
                    : { top: px(drag.at), left: px(outline.x), width: px(outline.width), height: 0 }
                }
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** A selected table's columns (or rows) as their strips take them: index, start and size in
 * slide px. Rows as drawn, which may be taller than set, to fit their text. */
function strips(
  t: NonNullable<ReturnType<typeof tableOf>>,
  outline: { x: number; y: number; width: number; height: number },
  axis: 'column' | 'row',
  rowEdges: readonly { index: number; y: number }[],
): { index: number; at: number; size: number }[] {
  if (axis === 'row') {
    let at = outline.y;
    return rowEdges.map(({ index, y }) => {
      const strip = { index, at, size: y - at };
      at = y;
      return strip;
    });
  }
  let at = outline.x;
  return t.columns.map(([, size], index) => {
    const strip = { index, at, size };
    at += size;
    return strip;
  });
}

/** Whether the selected cells are the whole of a column (or row). */
function whole(
  range: { from: [number, number]; to: [number, number] } | undefined,
  t: NonNullable<ReturnType<typeof tableOf>>,
  axis: 'column' | 'row',
  index: number,
): boolean {
  if (!range) return false;
  const [r0, r1] = [Math.min(range.from[0], range.to[0]), Math.max(range.from[0], range.to[0])];
  const [c0, c1] = [Math.min(range.from[1], range.to[1]), Math.max(range.from[1], range.to[1])];
  return axis === 'column'
    ? r0 === 0 && r1 === t.rows.length - 1 && index >= c0 && index <= c1
    : c0 === 0 && c1 === t.columns.length - 1 && index >= r0 && index <= r1;
}
