import { useLayoutEffect, useRef, useState } from 'react';

import { lineBounds } from './dom.ts';
import { type DocIndex, lengthOf, type Styles, styleOf } from './model.ts';
import { Piece } from './Piece.tsx';
import { focusedLines, LINE_FOCUS, type LineFocus } from './reader.ts';

type Line = { top: number; bottom: number };

export function ImmersiveReader({
  index,
  styles,
  close,
}: {
  index: DocIndex;
  styles: Styles;
  close: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(150);
  const [focus, setFocus] = useState<LineFocus>('off');
  const [lines, setLines] = useState<Line[]>([]);
  const [start, setStart] = useState(0);
  const scale = size / 100;
  const shown = focusedLines(start, lines.length, LINE_FOCUS[focus]);
  const first = lines[shown.start];
  const last = lines[shown.end - 1];

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    exit.current?.focus();
    return () => dialog?.close();
  }, []);

  useLayoutEffect(() => {
    const area = scroll.current;
    const content = article.current;
    if (area === null || content === null || focus === 'off' || index.paragraphs.length === 0)
      return;

    function measure() {
      if (area === null || content === null) return;
      const top = area.getBoundingClientRect().top - area.scrollTop;
      const next: Line[] = [];
      for (const piece of content.querySelectorAll<HTMLElement>('p')) {
        const bounds = lineBounds(piece, scale);
        for (let i = 1; i < bounds.length; i++) {
          next.push({ top: (bounds[i - 1] ?? 0) - top, bottom: (bounds[i] ?? 0) - top });
        }
      }
      setLines(next);
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(area);
    return () => observer.disconnect();
  }, [index, scale, focus]);

  useLayoutEffect(() => {
    const area = scroll.current;
    if (area === null || focus === 'off' || first === undefined || last === undefined) return;
    if (first.top < area.scrollTop) area.scrollTop = first.top;
    if (last.bottom > area.scrollTop + area.clientHeight) {
      area.scrollTop = Math.max(first.top, last.bottom - area.clientHeight);
    }
  }, [focus, first, last]);

  function dismiss() {
    modal.current?.close();
    close();
  }

  return (
    <dialog
      ref={modal}
      className="doc-reader"
      aria-label="Immersive Reader"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
      onKeyDown={(e) => {
        if (focus === 'off' || e.target instanceof HTMLSelectElement) return;
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        setStart(
          focusedLines(
            shown.start + (e.key === 'ArrowDown' ? 1 : -1),
            lines.length,
            LINE_FOCUS[focus],
          ).start,
        );
      }}
    >
      <header className="doc-reader-tools">
        <button type="button" ref={exit} onClick={dismiss}>
          Exit Immersive Reader
        </button>
        <div role="group" aria-label="Text Size">
          <span aria-hidden="true">Text Size</span>
          <button
            type="button"
            aria-label="Decrease Text Size"
            disabled={size === 125}
            onClick={() => setSize(size - 25)}
          >
            A−
          </button>
          <button
            type="button"
            aria-label="Increase Text Size"
            disabled={size === 300}
            onClick={() => setSize(size + 25)}
          >
            A+
          </button>
        </div>
        <label>
          Line Focus
          <select
            value={focus}
            onChange={(e) => {
              const next = e.currentTarget.value as LineFocus;
              setFocus(next);
              if (focus === 'off') setStart(0);
              scroll.current?.focus({ preventScroll: true });
            }}
          >
            <option value="off">Off</option>
            <option value="one">One line</option>
            <option value="three">Three lines</option>
            <option value="five">Five lines</option>
          </select>
        </label>
        {focus !== 'off' && lines.length > 0 ? (
          <span role="status" aria-label="Focused lines">
            {shown.end - shown.start === 1
              ? `Line ${shown.end}`
              : `Lines ${shown.start + 1} to ${shown.end}`}{' '}
            of {lines.length}
          </span>
        ) : null}
      </header>
      <div
        ref={scroll}
        className="doc-reader-scroll"
        role="region"
        aria-label="Reading area"
        tabIndex={0}
      >
        <div ref={article} className="doc-reader-text" style={{ zoom: scale }}>
          {index.paragraphs.map((paragraph) => (
            <Piece
              key={paragraph.id}
              paragraph={paragraph}
              json={JSON.stringify(paragraph)}
              style={styleOf(styles, paragraph)}
              from={0}
              to={lengthOf(paragraph)}
              first
              last
              margin={0}
            />
          ))}
        </div>
        {focus !== 'off' && first !== undefined && last !== undefined ? (
          <div
            className="doc-reader-spotlight"
            aria-hidden="true"
            style={{ top: first.top, height: last.bottom - first.top }}
          />
        ) : null}
      </div>
    </dialog>
  );
}
