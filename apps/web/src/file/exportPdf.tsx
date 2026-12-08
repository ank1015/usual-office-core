// Export › Choose Tabs… › PDF (DOCS-BOOK-009): every ticked tab's pages in one print. A sheet's
// pages are planned from the workbook's grids, as its print view plans them. A document's pages
// are laid out by its editor, so each ticked document is shown in turn and its print pages,
// drawn off screen, are kept; then the tab that was showing comes back and the preview opens.

import type { Workbook } from '@usual-office/core/sheets';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import type { PrintPage as CanvasPage } from '../canvas/io/PrintPreview.tsx';
import { lateFrames, usePrintReady } from '../canvas/io/printReady.ts';
import { CanvasPdfPart } from '../canvas/io/workbookPdf.tsx';
import { printDocument } from '../doc/print.ts';
import { navigate } from '../route.ts';
import { PrintPage } from '../sheet/print/PrintPage.tsx';
import { paperRules, plannedPages } from '../sheet/print/pages.ts';
import '../sheet/print/print.css';
import { canvasKind, type FileRecord } from '../storage.ts';
import './export.css';

/** A document's print pages as drawn: the section's style and its pages' markup. */
type DocPages = { style: string; html: string };

type PdfJob = {
  book: string;
  name: string;
  /** The tab showing when Export was chosen: shown again when the pages are ready. */
  back: string;
  tabs: readonly FileRecord[];
  docs: readonly string[];
  at: number;
  pages: ReadonlyMap<string, DocPages>;
  /** Each ticked canvas tab's pages (CANVAS-IO-010), made before the job starts. */
  canvases: ReadonlyMap<string, readonly CanvasPage[]>;
  phase: 'preparing' | 'preview';
  /** When Export was chosen: what a sheet's header date and time show. */
  made: number;
};

let job: PdfJob | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function set(next: PdfJob | undefined) {
  job = next;
  for (const listener of listeners) listener();
}

/** Starts the PDF of these tabs, in tab order. */
export function startPdf(
  book: string,
  name: string,
  back: string,
  tabs: readonly FileRecord[],
  canvases: ReadonlyMap<string, readonly CanvasPage[]> = new Map(),
) {
  const docs = tabs.filter((t) => !t.sheet && !canvasKind(t.kind)).map((t) => t.id);
  // The document showing is laid out first: it is already drawn.
  const ordered = docs.includes(back) ? [back, ...docs.filter((d) => d !== back)] : docs;
  set({
    book,
    name,
    back,
    tabs,
    docs: ordered,
    at: 0,
    pages: new Map(),
    canvases,
    phase: ordered.length ? 'preparing' : 'preview',
    made: Date.now(),
  });
}

const close = () => set(undefined);

function stop() {
  const was = job;
  set(undefined);
  if (was) navigate({ page: 'doc', book: was.book, id: was.back });
}

/** Whether a PDF is being made or previewed: a document's own print tree stays out of it. */
export function usePdfOpen(): boolean {
  return useSyncExternalStore(subscribe, () => job !== undefined);
}

/** Whether this document's print pages are wanted now, drawn off screen to be kept. */
export function usePdfCapture(id: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => id !== undefined && job?.phase === 'preparing' && job.docs[job.at] === id,
  );
}

/**
 * Page names are per document (`sheet-N`): a document's are made its own, so that pages of
 * several documents in one print keep their sizes.
 */
function ownPageNames(html: string, n: number) {
  return html
    .replaceAll(/@page sheet-(\d+)/g, `@page uo-doc${n}-$1`)
    .replaceAll(/page: ?sheet-(\d+)/g, `page: uo-doc${n}-$1`);
}

/** How long a document's pages must stay the same before they are kept, and the most to wait. */
const STEADY = 3;
const POLL_MS = 150;
const LONGEST_MS = 20_000;

/** Shows each document in turn and keeps its pages once they stop changing. */
function useCollect(current: string) {
  const state = useSyncExternalStore(subscribe, () => job);
  useEffect(() => {
    if (state?.phase !== 'preparing') return;
    const target = state.docs[state.at];
    if (target === undefined) {
      set({ ...state, phase: 'preview' });
      if (current !== state.back) navigate({ page: 'doc', book: state.book, id: state.back });
      return;
    }
    if (current !== target) {
      navigate({ page: 'doc', book: state.book, id: target });
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    let last = '';
    let same = 0;
    const started = performance.now();
    const tick = () => {
      const section = document.querySelector<HTMLElement>(
        `section.doc-print[data-capture="${CSS.escape(target)}"]`,
      );
      const html = section?.innerHTML ?? '';
      same = section && html === last && document.fonts.status === 'loaded' ? same + 1 : 0;
      last = html;
      if (section && (same >= STEADY || performance.now() - started > LONGEST_MS)) {
        if (job !== state) return;
        const pages = new Map(state.pages).set(target, {
          style: section.getAttribute('style') ?? '',
          html: ownPageNames(html, state.at),
        });
        set({ ...state, at: state.at + 1, pages });
        return;
      }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => clearTimeout(timer);
  }, [state, current]);
  return state;
}

function DocPart({ pages }: { pages: DocPages }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    ref.current?.setAttribute('style', pages.style);
  }, [pages.style]);
  return (
    <section ref={ref} className="doc-print" dangerouslySetInnerHTML={{ __html: pages.html }} />
  );
}

function SheetPart({
  workbook,
  tab,
  name,
  made,
}: {
  workbook: Workbook;
  tab: FileRecord;
  name: string;
  made: number;
}) {
  const sheet = tab.sheet ?? '';
  const now = new Date(made);
  const pages = plannedPages(
    workbook,
    workbook.printPlan({
      sheet,
      scope: 'sheet',
      ignorePrintArea: false,
      fields: {
        fileName: name,
        date: now.toLocaleDateString(),
        time: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      },
    }),
    () => tab.name,
  );
  return (
    <div className="sheet-print-part">
      <style>{paperRules(pages)}</style>
      {pages.map(({ plan, page, pageName, sides }, i) => (
        <PrintPage key={i} page={page} plan={plan} sides={sides} pageName={pageName} />
      ))}
    </div>
  );
}

function Pages({ state, workbook }: { state: PdfJob; workbook: Workbook | undefined }) {
  return state.tabs.map((tab, i) => {
    const canvas = state.canvases.get(tab.id);
    if (canvas) return <CanvasPdfPart key={tab.id} pages={canvas} part={i} />;
    if (tab.sheet)
      return workbook ? (
        <SheetPart key={tab.id} workbook={workbook} tab={tab} name={state.name} made={state.made} />
      ) : null;
    const pages = state.pages.get(tab.id);
    return pages ? <DocPart key={tab.id} pages={pages} /> : null;
  });
}

function Preparing({ done, of }: { done: number; of: number }) {
  const modal = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={modal}
      className="x-dialog export-preparing"
      aria-label="Preparing pages"
      onCancel={(event) => {
        event.preventDefault();
        stop();
      }}
    >
      <p role="status">
        Preparing pages… {done} of {of}
      </p>
      <button type="button" className="x-btn" onClick={stop}>
        Cancel
      </button>
    </dialog>
  );
}

function Preview({ state, workbook }: { state: PdfJob; workbook: Workbook | undefined }) {
  const modal = useRef<HTMLDialogElement>(null);
  // A canvas tab's frames print once they have loaded (CANVAS-IO-010).
  const [printed, setPrinted] = useState<HTMLDivElement | null>(null);
  const print = usePrintReady(printed, String(state.made));
  useLayoutEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <>
      <dialog
        ref={modal}
        className="doc-print-preview workbook-print-preview"
        aria-label="Print Preview"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <header className="doc-print-toolbar">
          <h2>Print Preview</h2>
          <p>Click Print, then choose “Save as PDF” as the destination.</p>
          <div>
            <button type="button" className="x-btn" onClick={close}>
              Close
            </button>
            <button
              type="button"
              className="x-btn doc-print-button"
              disabled={!print.ready}
              onClick={() => printDocument(state.name)}
            >
              Print
            </button>
          </div>
        </header>
        {print.late ? <p role="alert">{lateFrames(print.late)}</p> : null}
        <section className="doc-print-preview-pages" aria-label="Preview pages">
          <Pages state={state} workbook={workbook} />
        </section>
      </dialog>
      {createPortal(
        <div
          ref={setPrinted}
          className="workbook-print-root"
          role="document"
          aria-label="Printed pages"
        >
          <Pages state={state} workbook={workbook} />
        </div>,
        document.body,
      )}
    </>
  );
}

/** The PDF of chosen tabs, while one is being made: kept in the workbook's screen. */
export function PdfExport({
  current,
  workbook,
}: {
  current: string;
  workbook?: Workbook | undefined;
}) {
  const state = useCollect(current);
  if (state === undefined) return null;
  if (state.phase === 'preparing')
    return <Preparing done={Math.min(state.at + 1, state.docs.length)} of={state.docs.length} />;
  return <Preview state={state} workbook={workbook} />;
}
