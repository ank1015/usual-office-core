// The grid's scroll bars, as Excel for the web draws them: thin thumbs over the cells' right and
// bottom edges, shown while the grid scrolls and while the pointer is on them, hidden otherwise. The
// browser's own scroll bars are hidden: the grid still scrolls natively (wheel, touch, keys).

import { type PointerEvent, useEffect, useRef, useState } from 'react';

import { COLUMN_HEADER, ROW_HEADER, SCROLL_BAR } from './gridGeometry.ts';
import type { useGridViewport } from './useGridViewport.ts';

/** The shortest a thumb gets, in pixels, so that it can still be taken. */
const MIN_THUMB = 24;
/** Room left at the end of each bar for the other one. */
const CORNER = SCROLL_BAR;
/** How long the bars stay after the grid stopped scrolling, in milliseconds. */
const LINGER_MS = 1000;

type Viewport = ReturnType<typeof useGridViewport>;
type Axis = Viewport['view']['x'];

/** Where the thumb is along its track and how long it is, in screen pixels. */
function thumbOf(axis: Axis, track: number) {
  const whole = axis.logicalMax + axis.size;
  const length =
    whole <= 0 ? track : Math.min(track, Math.max(MIN_THUMB, (track * axis.size) / whole));
  const room = Math.max(0, track - length);
  const start = axis.logicalMax > 0 ? (room * axis.logical) / axis.logicalMax : 0;
  return { start, length, room };
}

export function GridScrollbars({ viewport }: { viewport: Viewport }) {
  const { view, zoom } = viewport;
  const { x, y } = view;
  const [moving, setMoving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [over, setOver] = useState(false);
  const drag = useRef<{ vertical: boolean; from: number; start: number; per: number }>(undefined);

  // Shown for a while after each scroll of the grid.
  const grid = viewport.ref;
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      setMoving(true);
      clearTimeout(timer);
      timer = setTimeout(() => setMoving(false), LINGER_MS);
    };
    element.addEventListener('scroll', scrolled, { passive: true });
    return () => {
      element.removeEventListener('scroll', scrolled);
      clearTimeout(timer);
    };
  }, [grid]);

  const height = Math.max(0, (y.size - COLUMN_HEADER) * zoom - CORNER);
  const width = Math.max(0, (x.size - ROW_HEADER) * zoom - CORNER);
  const vertical = thumbOf(y, height);
  const horizontal = thumbOf(x, width);

  function start(e: PointerEvent<HTMLDivElement>, isVertical: boolean) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const axis = isVertical ? y : x;
    const thumb = isVertical ? vertical : horizontal;
    viewport.hold(true);
    setDragging(true);
    drag.current = {
      vertical: isVertical,
      from: isVertical ? e.clientY : e.clientX,
      start: axis.logical,
      per: thumb.room > 0 ? axis.logicalMax / thumb.room : 0,
    };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture) return;
    const delta = (gesture.vertical ? e.clientY : e.clientX) - gesture.from;
    const to = gesture.start + delta * gesture.per;
    const now = viewport.read();
    if (gesture.vertical) viewport.scrollTo(now.x.logical, to);
    else viewport.scrollTo(to, now.y.logical);
  }

  function end() {
    if (!drag.current) return;
    drag.current = undefined;
    setDragging(false);
    viewport.hold(false);
  }

  /** A click on the track, off the thumb, pages that way, as a scroll bar does. */
  function page(e: PointerEvent<HTMLDivElement>, isVertical: boolean) {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const at = isVertical ? e.clientY - rect.top : e.clientX - rect.left;
    const thumb = isVertical ? vertical : horizontal;
    const now = viewport.read();
    const axis = isVertical ? now.y : now.x;
    const step =
      (axis.size - (isVertical ? COLUMN_HEADER : ROW_HEADER)) * (at < thumb.start ? -1 : 1);
    if (isVertical) viewport.scrollTo(now.x.logical, now.y.logical + step);
    else viewport.scrollTo(now.x.logical + step, now.y.logical);
  }

  const shown = moving || dragging || over;
  return (
    <div
      className="grid-scrollbars"
      data-shown={shown || undefined}
      onPointerOver={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
    >
      {y.logicalMax > 0 ? (
        <div
          className="grid-scrollbar grid-scrollbar-vertical"
          role="scrollbar"
          aria-label="Vertical scroll bar"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={Math.round(y.logicalMax)}
          aria-valuenow={Math.round(y.logical)}
          style={{ top: COLUMN_HEADER * zoom, height }}
          onPointerDown={(e) => page(e, true)}
        >
          <div
            className="grid-scrollbar-thumb"
            style={{ top: vertical.start, height: vertical.length }}
            onPointerDown={(e) => start(e, true)}
            onPointerMove={move}
            onPointerUp={end}
            onLostPointerCapture={end}
          />
        </div>
      ) : null}
      {x.logicalMax > 0 ? (
        <div
          className="grid-scrollbar grid-scrollbar-horizontal"
          role="scrollbar"
          aria-label="Horizontal scroll bar"
          aria-orientation="horizontal"
          aria-valuemin={0}
          aria-valuemax={Math.round(x.logicalMax)}
          aria-valuenow={Math.round(x.logical)}
          style={{ left: ROW_HEADER * zoom, width }}
          onPointerDown={(e) => page(e, false)}
        >
          <div
            className="grid-scrollbar-thumb"
            style={{ left: horizontal.start, width: horizontal.length }}
            onPointerDown={(e) => start(e, false)}
            onPointerMove={move}
            onPointerUp={end}
            onLostPointerCapture={end}
          />
        </div>
      ) : null}
    </div>
  );
}
