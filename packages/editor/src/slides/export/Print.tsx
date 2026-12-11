// File › Print (SLIDES-TAB-005, SLIDES-RENDER-006), as PowerPoint for the web's: full page slides,
// slides with notes, or handouts, straight to the browser's print, where Save as PDF writes the
// file. Each page is an SVG whose text is text, at its own page size with no margin.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { printDocument } from '../../doc/print.ts';
import type { SlidesBook } from '../slidesBook.ts';
import { decodeImages, deckPages, fontsReady, type Layout, pageSvg } from './pages.ts';
import './export.css';

/** Handouts are three slides a page, down its left. */
const HANDOUTS_PER_PAGE = 3;

type Printed = { id: string; width: number; height: number; svg: string }[];

async function pictureUrl(canvas: HTMLCanvasElement, urls: string[]): Promise<string> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return canvas.toDataURL('image/png');
  const url = URL.createObjectURL(blob);
  urls.push(url);
  // Decoded before printing, so no page prints without its pictures.
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => undefined);
  return url;
}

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
  const [pages, setPages] = useState<Printed>();
  const done = useRef(close);
  useLayoutEffect(() => {
    done.current = close;
  });

  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    void (async () => {
      await fontsReady();
      const image = await decodeImages(book);
      const slides = book.deck.summary().slides.map((s) => s.id);
      const out: Printed = [];
      for (const [i, page] of deckPages(book, slides, layout, HANDOUTS_PER_PAGE).entries()) {
        if (!live) return;
        const svg = await pageSvg(page, image, (canvas) => pictureUrl(canvas, urls));
        out.push({ id: `${i}`, width: page.width, height: page.height, svg });
      }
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
        <div
          key={page.id}
          className="sl-print-page"
          style={{ page: `uo-slides-${i}`, width: page.width, height: page.height }}
          // The page's own markup, made from the deck by pageSvg, its text escaped there.
          // oxlint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{ __html: page.svg }}
        />
      ))}
    </div>,
    document.body,
  );
}
