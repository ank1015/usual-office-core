// PDF and Print (CANVAS-IO-006): a print preview with one page per frame, at the frame's size,
// each holding the frame's render form in a sandboxed iframe so text stays text. Print hands it
// to the browser, where Save as PDF writes the file.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { printDocument } from '../../doc/print.ts';
import { openDialog } from '../../editor/ribbon/hosts.tsx';
import { usePortalRoot } from '../../host.tsx';
import type { CanvasSession } from '../session.ts';
import { exportSource, tabName } from './context.ts';
import { MAX_PDF_FRAMES } from './exportNames.ts';
import { lateFrames, usePrintReady } from './printReady.ts';
import { FrameOnPage, framePages, PrintedFrames, type PrintPage } from './printedFrames.tsx';
import './io.css';

export type { PrintPage };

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
  const place = usePortalRoot();
  const modal = useRef<HTMLDialogElement>(null);
  const [printed, setPrinted] = useState<HTMLDivElement | null>(null);
  const print = usePrintReady(printed, pages?.map((p) => p.id).join(' ') ?? '');

  useEffect(() => {
    let live = true;
    void (async () => {
      const made = await framePages(exportSource(session), frames);
      if (!live) return;
      setPages(made.pages);
      setLeft(made.left);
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
              <PrintedFrames pages={pages} names="uo-canvas-" />
            </div>,
            place,
          )
        : null}
    </>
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
