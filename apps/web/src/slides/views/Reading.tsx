// Reading view (SLIDES-EDIT-011): the shown slide fitted to the space under the ribbon, on a
// dark backdrop; clicks and keys move through the slides that are not hidden, then an end page.
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';

import { useDeckVersion, useRepaint } from '../hooks.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { leaveReading, readingEdge, readingStep } from './mode.ts';
import { SlideCanvas } from './SlideCanvas.tsx';
import './views.css';

const NEXT = new Set([' ', 'Enter', 'ArrowRight', 'ArrowDown', 'PageDown', 'n']);
const BACK = new Set(['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p']);

export function Reading({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const version = useDeckVersion(book);
  const repaint = useRepaint();
  const slide = useView(view, (s) => s.slide);
  const ended = useView(view, (s) => s.ended);
  const area = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const { width: sw, height: sh } = book.deck.summary();

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    fit();
    el.focus({ preventScroll: true });
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scale = Math.min(room.width / sw, room.height / sh);
  const width = Math.floor(sw * scale);
  const height = Math.floor(sh * scale);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (NEXT.has(e.key)) readingStep(book, view, 1);
    else if (BACK.has(e.key)) readingStep(book, view, -1);
    else if (e.key === 'Home' || e.key === 'End') readingEdge(book, view, e.key === 'End');
    else if (e.key === 'Escape') leaveReading(book, view);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div
      ref={area}
      className="sl-reading"
      role="application"
      aria-label="Reading View"
      tabIndex={0}
      onKeyDown={key}
      onClick={() => readingStep(book, view, 1)}
    >
      {ended ? (
        <p className="sl-reading-end">End of slide show, click to exit.</p>
      ) : (
        slide &&
        width > 0 &&
        height > 0 && (
          <SlideCanvas
            book={book}
            slide={slide}
            width={width}
            height={height}
            version={version}
            repaint={repaint}
            className="sl-reading-slide"
            label="Slide"
          />
        )
      )}
    </div>
  );
}
