import { memo, type PointerEvent, useRef, useState } from 'react';

import type { TabStop } from '@usual-office/core/docs';
import { formatParagraphs, withStop } from './paragraphCommands.ts';
import { type PageSize, pixels } from './pages.ts';
import {
  type Indent,
  type Indents,
  INDENT_INCREMENT,
  indentLimits,
  markerPosition,
  snapIndent,
} from './ruler.ts';

/** Word's indent markers, outlined: ▽ first line, △ over a box for the left, △ for the right. */
const MARKER_SHAPES: Record<Indent, string> = {
  indentFirst: 'M.5.5h9v2L5 7 .5 2.5z',
  indentLeft: 'M5 .5l4.5 4.5v1.5h-9V5zM.5 6.5h9v3h-9z',
  indentRight: 'M5 .5l4.5 4.5v2.5h-9V5z',
};

const MARKERS = [
  ['indentFirst', 'First Line Indent'],
  ['indentLeft', 'Left Indent'],
  ['indentRight', 'Right Indent'],
] as const;

export const DocRuler = memo(
  function DocRuler({
    page,
    scale,
    indents,
    onIndent,
    tabStops = [],
  }: {
    page: PageSize;
    tabStops?: TabStop[] | undefined;
    scale: number;
    indents: Indents;
    onIndent: (key: Indent, value: number) => void;
  }) {
    const drag = useRef<{ key: Indent; id: number; start: number; value: number } | undefined>(
      undefined,
    );
    const [preview, setPreview] = useState<{ key: Indent; value: number }>();
    const shown = preview === undefined ? indents : { ...indents, [preview.key]: preview.value };
    const position = (points: number) => pixels(points) * scale;

    const [movingStop, setMovingStop] = useState<{ old: number; position: number }>();
    const tabPosition = (x: number, el: HTMLElement | null) =>
      snapIndent((x - (el?.getBoundingClientRect().left ?? x)) / position(1) - page.margins.left, {
        min: 0,
        max: page.width - page.margins.left - page.margins.right,
      });
    function move(e: PointerEvent<HTMLButtonElement>, commit: boolean) {
      const held = drag.current;
      if (held === undefined || held.id !== e.pointerId) return;
      const dx = e.clientX - held.start;
      const direction = held.key === 'indentRight' ? -1 : 1;
      const value =
        dx === 0
          ? held.value
          : snapIndent(
              held.value + (dx * direction) / position(1),
              indentLimits(held.key, page, indents),
            );
      if (commit) {
        drag.current = undefined;
        setPreview(undefined);
        if (value !== held.value) onIndent(held.key, value);
      } else setPreview({ key: held.key, value });
    }

    return (
      <div className="doc-ruler-bar">
        <div
          className="doc-ruler"
          role="group"
          aria-label="Ruler"
          onPointerDown={(e) => {
            if (e.button !== 0 || (e.target as Element).closest('button')) return;
            e.preventDefault();
            const pos = tabPosition(e.clientX, e.currentTarget);
            formatParagraphs((p) => ({
              tabStops: withStop(p.tabStops ?? [], {
                position: pos,
                alignment: 'left',
                leader: 'none',
              }),
            }));
          }}
          style={{ width: position(page.width) }}
        >
          <div
            className="doc-ruler-margin"
            style={{ left: 0, width: position(page.margins.left) }}
          />
          <div
            className="doc-ruler-margin"
            style={{ right: 0, width: position(page.margins.right) }}
          />
          {/* As Word's, counted from the left margin both ways: inches numbered, halves a line,
              quarters a dot. */}
          {Array.from(
            { length: Math.floor(page.width / (INDENT_INCREMENT * 2)) + 1 },
            (_, i) => i - Math.floor(page.margins.left / (INDENT_INCREMENT * 2)),
          ).map((quarter) => {
            const at = page.margins.left + quarter * INDENT_INCREMENT * 2;
            if (quarter === 0 || at <= 0 || at >= page.width) return null;
            const inch = quarter % 4 === 0;
            return (
              <span
                key={quarter}
                className="doc-ruler-tick"
                style={{ left: position(at) }}
                data-inch={inch || undefined}
                data-half={(!inch && quarter % 2 === 0) || undefined}
                aria-hidden="true"
              >
                {inch ? Math.abs(quarter / 4) : undefined}
              </span>
            );
          })}
          {tabStops.map((stop) => (
            <button
              type="button"
              role="slider"
              className="doc-ruler-stop"
              key={stop.position}
              aria-label={stop.alignment + ' tab stop'}
              aria-valuemin={0}
              aria-valuemax={page.width}
              aria-valuenow={stop.position}
              style={{
                left: position(
                  page.margins.left +
                    (movingStop?.old === stop.position ? movingStop.position : stop.position),
                ),
              }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                setMovingStop({ old: stop.position, position: stop.position });
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId))
                  setMovingStop({
                    old: stop.position,
                    position: tabPosition(e.clientX, e.currentTarget.parentElement),
                  });
              }}
              onPointerUp={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const pos = tabPosition(e.clientX, e.currentTarget.parentElement);
                formatParagraphs((p) => ({
                  tabStops: withStop(
                    (p.tabStops ?? []).filter((s) => s.position !== stop.position),
                    { ...stop, position: pos },
                  ),
                }));
                setMovingStop(undefined);
              }}
              onKeyDown={(e) => {
                if (!['ArrowLeft', 'ArrowRight', 'Delete'].includes(e.key)) return;
                e.preventDefault();
                const pos = Math.max(0, stop.position + (e.key === 'ArrowLeft' ? -9 : 9));
                formatParagraphs((p) => {
                  const kept = (p.tabStops ?? []).filter((s) => s.position !== stop.position);
                  return {
                    tabStops:
                      e.key === 'Delete' ? kept : withStop(kept, { ...stop, position: pos }),
                  };
                });
              }}
            >
              {{ left: '└', right: '┘', center: '┴', decimal: '⊥', bar: '│' }[stop.alignment]}
            </button>
          ))}
          {MARKERS.map(([key, label]) => {
            const limits = indentLimits(key, page, indents);
            return (
              <button
                key={key}
                type="button"
                role="slider"
                className="doc-ruler-marker"
                data-indent={key}
                aria-label={label}
                aria-valuemin={Math.min(limits.min, shown[key])}
                aria-valuemax={Math.max(limits.max, shown[key])}
                aria-valuenow={shown[key]}
                aria-valuetext={`${shown[key] / 72} in`}
                style={{ left: position(markerPosition(key, page, shown)) }}
                onPointerDown={(e) => {
                  if (e.button !== 0 || drag.current !== undefined) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = { key, id: e.pointerId, start: e.clientX, value: indents[key] };
                }}
                onPointerMove={(e) => move(e, false)}
                onPointerUp={(e) => move(e, true)}
                onLostPointerCapture={(e) => {
                  if (drag.current?.id !== e.pointerId) return;
                  drag.current = undefined;
                  setPreview(undefined);
                }}
                onKeyDown={(e) => {
                  const direction =
                    e.key === 'ArrowRight' || e.key === 'ArrowUp'
                      ? 1
                      : e.key === 'ArrowLeft' || e.key === 'ArrowDown'
                        ? -1
                        : undefined;
                  if (direction === undefined) return;
                  e.preventDefault();
                  const value = snapIndent(indents[key] + direction * INDENT_INCREMENT, limits);
                  if (value !== indents[key]) onIndent(key, value);
                }}
              >
                <svg viewBox={key === 'indentLeft' ? '0 0 10 10' : '0 0 10 8'} aria-hidden="true">
                  <path d={MARKER_SHAPES[key]} />
                </svg>
              </button>
            );
          })}
        </div>
      </div>
    );
  },
  (a, b) =>
    a.scale === b.scale &&
    a.onIndent === b.onIndent &&
    a.page.width === b.page.width &&
    a.page.margins.left === b.page.margins.left &&
    a.page.margins.right === b.page.margins.right &&
    MARKERS.every(([key]) => a.indents[key] === b.indents[key]) &&
    JSON.stringify(a.tabStops) === JSON.stringify(b.tabStops),
);
