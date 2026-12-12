// File › Print (SLIDES-TAB-005, SLIDES-RENDER-006), as PowerPoint for the web's: full page slides,
// slides with notes, or handouts, straight to the browser's print, where Save as PDF writes the
// file. Each page is an SVG whose text is text, at its own page size with no margin.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { printDocument } from '../../doc/print.ts';
import { usePortalRoot } from '../../host.tsx';
import type { SlidesBook } from '../slidesBook.ts';
import type { Layout } from './pages.ts';
import { PrintedSlide, printedPages, type PrintedPage } from './printed.tsx';
import './export.css';

/** Handouts are three slides a page, down its left. */
const HANDOUTS_PER_PAGE = 3;

export function SlidesPrint({
  book,
  name,
  layout,
  close,
}: {
  book: SlidesBook;
  name: string;
  layout: Layout;
  close: () => void;
}) {
  const [pages, setPages] = useState<PrintedPage[]>();
  const place = usePortalRoot();
  const done = useRef(close);
  useLayoutEffect(() => {
    done.current = close;
  });

  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    void (async () => {
      const slides = book.deck.summary().slides.map((s) => s.id);
      const out = await printedPages(book, slides, layout, urls, {
        perPage: HANDOUTS_PER_PAGE,
        live: () => live,
      });
      if (live) setPages(out);
    })();
    return () => {
      live = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [book, layout]);

  // Printed once the pages are in the document; gone when the browser's print closes.
  useLayoutEffect(() => {
    if (!pages) return;
    const end = () => done.current();
    if (!pages.length) {
      end();
      return;
    }
    window.addEventListener('afterprint', end, { once: true });
    printDocument(name, book.editor);
    return () => window.removeEventListener('afterprint', end);
    // Once per set of pages: the name is the tab's when they were made.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, [pages]);

  if (!pages?.length) return null;
  return createPortal(
    <div className="sl-print-root" role="document" aria-label="Printed pages">
      <style>
        {pages
          .map(
            (page, i) =>
              `@page uo-slides-${i} { size: ${page.width}px ${page.height}px; margin: 0 }`,
          )
          .join('\n')}
      </style>
      {pages.map((page, i) => (
        <PrintedSlide key={page.id} page={page} style={{ page: `uo-slides-${i}` }} />
      ))}
    </div>,
    place,
  );
}
