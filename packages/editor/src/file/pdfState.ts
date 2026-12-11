import { useSyncExternalStore } from 'react';

import type { PrintPage as CanvasPage } from '../canvas/io/PrintPreview.tsx';
import { canvasKind, type FileRecord } from '@usual-office/session/indexeddb';

/** A document's print pages as drawn: the section's style and its pages' markup. */
export type DocPages = { style: string; html: string };

export type PdfJob = {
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

export function subscribePdf(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPdfJob(): PdfJob | undefined {
  return job;
}

export function setPdfJob(next: PdfJob | undefined) {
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
  const docs = tabs
    .filter((t) => !t.sheet && !canvasKind(t.kind) && t.kind !== 'slides')
    .map((t) => t.id);
  // The document showing is laid out first: it is already drawn.
  const ordered = docs.includes(back) ? [back, ...docs.filter((d) => d !== back)] : docs;
  setPdfJob({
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

/** Whether a PDF is being made or previewed: a document's own print tree stays out of it. */
export function usePdfOpen(): boolean {
  return useSyncExternalStore(subscribePdf, () => job !== undefined);
}

/** Whether this document's print pages are wanted now, drawn off screen to be kept. */
export function usePdfCapture(id: string | undefined): boolean {
  return useSyncExternalStore(
    subscribePdf,
    () => id !== undefined && job?.phase === 'preparing' && job.docs[job.at] === id,
  );
}
