// View › Ruler (SLIDES-EDIT-001): inch rulers above and beside the slide. While text is edited,
// 0 is where its text starts, and the top ruler has the paragraph's first-line, hanging and left
// indent markers and its tab stops: dragged to move them, a click adding a tab stop, a tab stop
// dragged off the ruler taking it away.
import type { ObjectView, TextFormat } from '@usual-office/core/slides';
import { type PointerEvent, useState } from 'react';

import { formatParagraphs } from './commands.ts';
import { PX_PER_INCH } from './shapeCommands.ts';
import type { SlidesBook } from './slidesBook.ts';
import type { SlidesView } from './view.ts';

const SIZE = 20;
const GAP = 6;

type Drag =
  | { kind: 'first' | 'hanging' | 'left'; at: number }
  | { kind: 'tab'; index: number; at: number; off: boolean };

/** An inch scale's ticks along `length` px, its 0 at `origin`: eighths, halves and numbers. */
function Ticks({
  length,
  origin,
  z,
  vertical,
}: {
  length: number;
  origin: number;
  z: number;
  vertical: boolean;
}) {
  const step = (PX_PER_INCH / 8) * z;
  const first = Math.ceil(-origin / step);
  const last = Math.floor((length - origin) / step);
  const marks = [];
  for (let i = first; i <= last; i++) {
    const at = origin + i * step;
    const inch = i % 8 === 0;
    const half = i % 4 === 0;
    const size = inch ? 0 : half ? 6 : 3;
    if (inch && i !== 0)
      marks.push(
        <text
          key={i}
          className="sl-ruler-number"
          x={vertical ? SIZE / 2 : at}
          y={vertical ? at : SIZE / 2}
          dominantBaseline="central"
          textAnchor="middle"
        >
          {Math.abs(i / 8)}
        </text>,
      );
    else if (!inch)
      marks.push(
        vertical ? (
          <line key={i} x1={SIZE / 2 - size / 2} x2={SIZE / 2 + size / 2} y1={at} y2={at} />
        ) : (
          <line key={i} x1={at} x2={at} y1={SIZE / 2 - size / 2} y2={SIZE / 2 + size / 2} />
        ),
      );
  }
  return <g className="sl-ruler-ticks">{marks}</g>;
}

export function Ruler({
  book,
  view,
  object,
  left,
  top,
  width,
  height,
  z,
}: {
  book: SlidesBook;
  view: SlidesView;
  /** The object whose text is edited. */
  object: ObjectView | undefined;
  left: number;
  top: number;
  width: number;
  height: number;
  z: number;
}) {
  const [drag, setDrag] = useState<Drag>();
  const editing = view.state.editing;
  let format: TextFormat | undefined;
  try {
    format =
      object && editing
        ? book.deck.textFormat(
            object.id,
            Math.min(editing.anchor, editing.focus),
            Math.max(editing.anchor, editing.focus),
          )
        : undefined;
  } catch {
    format = undefined;
  }
  // Where the text starts and ends, in slide px; the slide when no text is edited.
  const [il, it, ir, ib] = format?.body.insets ?? [0, 0, 0, 0];
  const x0 = object && format ? object.x + il : 0;
  const x1 = object && format ? object.x + object.width - ir : width / z;
  const y0 = object && format ? object.y + it : 0;
  const y1 = object && format ? object.y + object.height - ib : height / z;
  const margin = format?.paragraph.marginLeft ?? 0;
  const indent = format?.paragraph.indent ?? 0;
  const tabs = format?.paragraph.tabs ?? [];
  const toPx = (v: number) => (x0 + v) * z;
  const fromEvent = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    // To the nearest sixteenth of an inch, within the text.
    const v = (e.clientX - r.left) / z - x0;
    const snapped = Math.round(v / (PX_PER_INCH / 16)) * (PX_PER_INCH / 16);
    return Math.max(0, Math.min(x1 - x0, snapped));
  };
  const shown = (kind: Drag['kind'], value: number, index?: number) =>
    drag && drag.kind === kind && (kind !== 'tab' || (drag.kind === 'tab' && drag.index === index))
      ? drag.at
      : value;
  const first = shown('first', margin + indent);
  const hanging = drag?.kind === 'left' ? drag.at : shown('hanging', margin);
  const firstShown = drag?.kind === 'left' ? drag.at + indent : first;

  function down(e: PointerEvent<SVGSVGElement>) {
    e.stopPropagation();
    e.preventDefault();
    if (!format) return;
    const marker = (e.target as Element).closest<SVGElement>('[data-marker]');
    const kind = marker?.dataset['marker'];
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = fromEvent(e);
    // A tab stop is a thin mark: a press within a few px of one takes it.
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const near = tabs.findIndex((t) => Math.abs(toPx(t) - x) <= 5);
    if (kind === 'first' || kind === 'hanging' || kind === 'left') setDrag({ kind, at });
    else if (kind === 'tab' || near >= 0)
      setDrag({
        kind: 'tab',
        index: kind === 'tab' ? Number(marker?.dataset['index']) : near,
        at,
        off: false,
      });
    else formatParagraphs(book, view, { tabs: [...tabs, at] });
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (!drag) return;
    const at = fromEvent(e);
    const r = e.currentTarget.getBoundingClientRect();
    if (drag.kind === 'tab') setDrag({ ...drag, at, off: Math.abs(e.clientY - r.top) > SIZE * 2 });
    else setDrag({ ...drag, at });
  }
  function up() {
    const d = drag;
    if (!d) return;
    setDrag(undefined);
    if (d.kind === 'tab') {
      const rest = tabs.filter((_, i) => i !== d.index);
      formatParagraphs(book, view, { tabs: d.off ? rest : [...rest, d.at] });
    } else if (d.kind === 'first') formatParagraphs(book, view, { indent: d.at - margin });
    else if (d.kind === 'hanging')
      formatParagraphs(book, view, { marginLeft: d.at, indent: margin + indent - d.at });
    else formatParagraphs(book, view, { marginLeft: d.at, indent });
  }

  return (
    <>
      <svg
        className="sl-ruler"
        style={{ left, top: top - SIZE - GAP, width, height: SIZE }}
        aria-label="Horizontal ruler"
        role="img"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
      >
        <rect className="sl-ruler-text" x={x0 * z} y={0} width={(x1 - x0) * z} height={SIZE} />
        <Ticks length={width} origin={x0 * z} z={z} vertical={false} />
        {format && (
          <>
            <path
              data-marker="first"
              className="sl-ruler-marker"
              d={`M${toPx(firstShown) - 4} 0H${toPx(firstShown) + 4}L${toPx(firstShown)} 6Z`}
            />
            <path
              data-marker="hanging"
              className="sl-ruler-marker"
              d={`M${toPx(hanging)} ${SIZE - 9}L${toPx(hanging) + 4} ${SIZE - 4}H${toPx(hanging) - 4}Z`}
            />
            <rect
              data-marker="left"
              className="sl-ruler-marker"
              x={toPx(hanging) - 4}
              y={SIZE - 4}
              width={8}
              height={4}
            />
            {tabs.map((tab, i) =>
              drag?.kind === 'tab' && drag.index === i && drag.off ? null : (
                <path
                  key={i}
                  data-marker="tab"
                  data-index={i}
                  className="sl-ruler-tab"
                  d={`M${toPx(shown('tab', tab, i))} ${SIZE - 9}V${SIZE - 3}H${toPx(shown('tab', tab, i)) + 5}`}
                />
              ),
            )}
          </>
        )}
      </svg>
      <svg
        className="sl-ruler"
        style={{ left: left - SIZE - GAP, top, width: SIZE, height }}
        aria-label="Vertical ruler"
        role="img"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <rect className="sl-ruler-text" x={0} y={y0 * z} width={SIZE} height={(y1 - y0) * z} />
        <Ticks length={height} origin={y0 * z} z={z} vertical />
      </svg>
    </>
  );
}
