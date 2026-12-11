// PDF and Print (CANVAS-IO-006): a print preview with one page per frame, at the frame's size,
// each holding the frame's render form in a sandboxed iframe so text stays text. Print hands it
// to the browser, where Save as PDF writes the file.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { printDocument } from '../../doc/print.ts';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import type { CanvasSession } from '../session.ts';
import { exportSource, tabName } from './context.ts';
import { MAX_PDF_FRAMES, pdfPageSize } from './exportNames.ts';
import { renderWithData } from './frameImage.ts';
import { lateFrames, printableHtml, usePrintReady } from './printReady.ts';
import './io.css';

export type PrintPage = {
  id: string;
  name: string;
  width: number;
  height: number;
  /** The page's size, the frame scaled down to fit when larger than a PDF page. */
  page: { width: number; height: number; scale: number };
  html: string;
};

export const tooLargeForPage = (name: string) => `${name} is too large for a PDF page.`;

/** Opens the print preview of these frames, in this order (at most 40 are printed). */
export function openCanvasPrint(session: CanvasSession, frames: readonly string[], name?: string) {
  openDialog(
    (close) => (
      <CanvasPrintPreview
        session={session}
        frames={frames.slice(0, MAX_PDF_FRAMES)}
        name={name ?? tabName(session)}
        close={close}
      />
    ),
    session.editor,
  );
}

/** File › Print: the shown page's visible frames in reading order. */
export function printPage(session: CanvasSession) {
  openCanvasPrint(session, session.canvas.readingOrder(session.view.page, { standalone: true }));
}

function CanvasPrintPreview({
  session,
  frames,
  name,
  close,
}: {
  session: CanvasSession;
  frames: readonly string[];
  name: string;
  close: () => void;
}) {
  const [pages, setPages] = useState<PrintPage[]>();
  const [left, setLeft] = useState<string[]>([]);
  const modal = useRef<HTMLDialogElement>(null);
  const [printed, setPrinted] = useState<HTMLDivElement | null>(null);
  const print = usePrintReady(printed, pages?.map((p) => p.id).join(' ') ?? '');

  useEffect(() => {
    let live = true;
    void (async () => {
      const source = exportSource(session);
      const made: PrintPage[] = [];
      const out: string[] = [];
      for (const id of frames) {
        const entry = session.canvas.frame(id);
        const page = pdfPageSize(entry);
        if (!page) {
          out.push(entry.name);
          continue;
        }
        const rendered = await renderWithData(source, id);
        made.push({
          id,
          name: entry.name,
          width: entry.width,
          height: entry.height,
          page,
          html: printableHtml(rendered.html),
        });
      }
      if (!live) return;
      setPages(made);
      setLeft(out);
    })();
    return () => {
      live = false;
    };
  }, [session, frames]);

  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <>
      <dialog
        ref={modal}
        className="canvas-print-preview"
        aria-label="Print Preview"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <header className="canvas-print-toolbar">
          <h2>Print Preview</h2>
          <div>
            <button type="button" className="x-btn" onClick={close}>
              Close
            </button>
            <button
              type="button"
              className="x-btn canvas-print-button"
              disabled={!pages?.length || !print.ready}
              onClick={() => printDocument(name, session.editor)}
            >
              Print
            </button>
          </div>
        </header>
        {print.late ? (
          <p className="canvas-print-note" role="alert">
            {lateFrames(print.late)}
          </p>
        ) : null}
        {left.map((frame) => (
          <p key={frame} className="canvas-print-note" role="status">
            {tooLargeForPage(frame)}
          </p>
        ))}
        <section className="canvas-print-pages" aria-label="Preview pages">
          {pages?.map((page) => (
            <PreviewPage key={page.id} page={page} />
          ))}
        </section>
      </dialog>
      {pages
        ? createPortal(
            <div
              ref={setPrinted}
              className="canvas-print-root"
              role="document"
              aria-label="Printed pages"
            >
              <style>
                {pages
                  .map(
                    (page, i) =>
                      `@page uo-canvas-${i} { size: ${page.page.width}px ${page.page.height}px; margin: 0 }`,
                  )
                  .join('\n')}
              </style>
              {pages.map((page, i) => (
                <div
                  key={page.id}
                  className="canvas-print-page"
                  style={{
                    page: `uo-canvas-${i}`,
                    width: page.page.width,
                    height: page.page.height,
                  }}
                >
                  <FrameOnPage page={page} title={page.name} />
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** The frame's render form at its own size, scaled to its page. */
export function FrameOnPage({ page, title }: { page: PrintPage; title: string }) {
  return (
    <iframe
      title={title}
      sandbox="allow-scripts"
      srcDoc={page.html}
      style={{
        width: page.width,
        height: page.height,
        transform: page.page.scale === 1 ? undefined : `scale(${page.page.scale})`,
      }}
    />
  );
}

/** A page of the preview, shrunk to fit the preview's width. */
function PreviewPage({ page }: { page: PrintPage }) {
  const fit = Math.min(1, 760 / page.page.width);
  return (
    <figure
      className="canvas-print-sheet"
      aria-label={`${page.name}, ${page.page.width} × ${page.page.height}`}
      style={{ width: page.page.width * fit, height: page.page.height * fit }}
    >
      <div style={{ transform: `scale(${fit})`, width: page.page.width, height: page.page.height }}>
        <FrameOnPage page={page} title={page.name} />
      </div>
    </figure>
  );
}
