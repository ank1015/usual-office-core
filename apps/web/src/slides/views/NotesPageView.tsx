// Notes Page view (SLIDES-EDIT-011): every slide's notes page, one under another, drawn as it
// prints (the PDF's notes pages are the same pages), each fitted to the window.
import { type KeyboardEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { deckPages, paintPage } from '../export/pages.ts';
import { useDeckVersion, useRepaint } from '../hooks.ts';
import { imageOf } from '../images.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { type SlidesView, useView } from '../view.ts';
import { showView } from './mode.ts';
import './views.css';

const PAD = 32;

export function NotesPageView({ book, view }: { book: SlidesBook; view: SlidesView }) {
  const version = useDeckVersion(book);
  const repaint = useRepaint();
  const shown = useView(view, (s) => s.slide);
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const slides = book.deck.summary().slides.map((s) => s.id);
  const pages = useMemo(
    () =>
      deckPages(
        book,
        book.deck.summary().slides.map((s) => s.id),
        'notes',
      ),
    // oxlint-disable-next-line react/memo-dependencies, react-hooks/exhaustive-deps
    [book, version, repaint],
  );
  const pageWidth = pages[0]?.width ?? 720;
  const pageHeight = pages[0]?.height ?? 960;
  const scale =
    room.width > 0
      ? Math.max(
          0.1,
          Math.min(1, (room.width - PAD * 2) / pageWidth, (room.height - PAD * 2) / pageHeight),
        )
      : 0;

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!scale) return;
    scroller.current
      ?.querySelector(`[data-slide="${CSS.escape(shown ?? '')}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [shown, scale]);

  useLayoutEffect(() => {
    scroller.current?.focus({ preventScroll: true });
  }, []);

  function key(e: KeyboardEvent<HTMLDivElement>) {
    const at = slides.indexOf(shown ?? '');
    const by = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = slides[Math.min(slides.length - 1, Math.max(0, at + by))];
    if (next) view.show(next);
  }

  return (
    <div
      ref={scroller}
      className="sl-notes-pages"
      role="list"
      aria-label="Notes Pages"
      tabIndex={0}
      onKeyDown={key}
    >
      {scale > 0 &&
        pages.map((page, i) => (
          <NotesPageCanvas
            key={page.slide}
            page={page}
            book={book}
            scale={scale}
            label={`Notes Page ${i + 1}`}
            current={page.slide === shown}
            drawn={`${version}:${repaint}`}
            onClick={() => view.show(page.slide)}
            onDoubleClick={() => {
              view.show(page.slide);
              view.set({ notes: true, focus: 'notes' });
              showView(book, view, 'normal');
            }}
          />
        ))}
    </div>
  );
}

function NotesPageCanvas({
  page,
  book,
  scale,
  label,
  current,
  drawn,
  onClick,
  onDoubleClick,
}: {
  page: ReturnType<typeof deckPages>[number];
  book: SlidesBook;
  scale: number;
  label: string;
  current: boolean;
  drawn: string;
  onClick: () => void;
  onDoubleClick: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.round(page.width * scale);
  const height = Math.round(page.height * scale);
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    const ctx = el.getContext('2d');
    if (!ctx) return;
    paintPage(ctx, page, scale * dpr, (asset) => imageOf(book.deck, asset));
    el.dataset['drawn'] = drawn;
  }, [page, book, scale, width, height, drawn]);
  return (
    <div
      className="sl-notes-page"
      role="listitem"
      aria-current={current || undefined}
      data-slide={page.slide}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <canvas ref={canvas} role="img" aria-label={label} style={{ width, height }} />
    </div>
  );
}
