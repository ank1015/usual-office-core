// PDF and Print (SLIDES-TAB-005, SLIDES-RENDER-006): a print preview of full page slides, notes
// pages or handouts, each page an SVG whose text is text, at its own page size with no margin.
// Print hands them to the browser, where Save as PDF writes the file.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { printDocument } from '../../doc/print.ts';
import type { SlidesBook } from '../slidesBook.ts';
import {
  decodeImages,
  deckPages,
  fontsReady,
  HANDOUTS,
  type Handouts,
  type Layout,
  pageSvg,
} from './pages.ts';
import './export.css';

type Printed = { key: string; pages: { id: string; width: number; height: number; svg: string }[] };

const LAYOUTS: readonly { value: string; label: string }[] = [
  { value: 'slides', label: 'Full Page Slides' },
  { value: 'notes', label: 'Notes Pages' },
  ...HANDOUTS.map((n) => ({
    value: `handouts-${n}`,
    label: `Handouts (${n} ${n === 1 ? 'Slide' : 'Slides'} per Page)`,
  })),
];

function parseLayout(value: string): { layout: Layout; perPage: Handouts } {
  if (value.startsWith('handouts-'))
    return { layout: 'handouts', perPage: Number(value.slice(9)) as Handouts };
  return { layout: value === 'notes' ? 'notes' : 'slides', perPage: 6 };
}

async function pictureUrl(canvas: HTMLCanvasElement, urls: string[]): Promise<string> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  if (!blob) return canvas.toDataURL('image/png');
  const url = URL.createObjectURL(blob);
  urls.push(url);
  // Decoded before Print is offered, so no page prints without its pictures.
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => undefined);
  return url;
}

export function SlidesPrintPreview({
  book,
  name,
  close,
}: {
  book: SlidesBook;
  name: string;
  close: () => void;
}) {
  const [choice, setChoice] = useState('slides');
  const [hidden, setHidden] = useState(false);
  const [printed, setPrinted] = useState<Printed>();
  const modal = useRef<HTMLDialogElement>(null);
  const key = `${choice}:${hidden}`;

  useEffect(() => {
    let live = true;
    const urls: string[] = [];
    void (async () => {
      await fontsReady();
      const image = await decodeImages(book);
      const { layout, perPage } = parseLayout(choice);
      const slides = book.deck
        .summary()
        .slides.filter((s) => hidden || !s.hidden)
        .map((s) => s.id);
      const pages = [];
      for (const [i, page] of deckPages(book, slides, layout, perPage).entries()) {
        if (!live) return;
        const svg = await pageSvg(page, image, (canvas) => pictureUrl(canvas, urls));
        pages.push({ id: `${i}`, width: page.width, height: page.height, svg });
      }
      if (live) setPrinted({ key, pages });
    })();
    return () => {
      live = false;
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [book, choice, hidden, key]);

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const ready = printed?.key === key;
  const pages = ready ? printed.pages : [];

  return (
    <>
      <dialog
        ref={modal}
        className="sl-print-preview"
        aria-label="Print Preview"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <header className="sl-print-toolbar">
          <h2>Print Preview</h2>
          <label className="sl-print-field">
            <span>Layout</span>
            <select value={choice} onChange={(e) => setChoice(e.target.value)}>
              {LAYOUTS.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <label className="sl-print-field">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            <span>Print Hidden Slides</span>
          </label>
          <div className="sl-print-actions">
            <button type="button" className="x-btn" onClick={close}>
              Close
            </button>
            <button
              type="button"
              className="x-btn sl-print-button"
              disabled={!ready || !pages.length}
              onClick={() => printDocument(name)}
            >
              Print
            </button>
          </div>
        </header>
        <section className="sl-print-pages" aria-label="Preview pages" aria-busy={!ready}>
          {pages.map((page, i) => {
            const fit = Math.min(1, 760 / page.width);
            return (
              <figure
                key={page.id}
                className="sl-print-sheet"
                aria-label={`Page ${i + 1}, ${Math.round(page.width)} × ${Math.round(page.height)}`}
                style={{ width: page.width * fit, height: page.height * fit }}
                // The page's own markup, made from the deck by pageSvg, its text escaped there.
                // oxlint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{ __html: page.svg }}
              />
            );
          })}
        </section>
      </dialog>
      {ready
        ? createPortal(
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
                  // oxlint-disable-next-line react/no-danger
                  dangerouslySetInnerHTML={{ __html: page.svg }}
                />
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
