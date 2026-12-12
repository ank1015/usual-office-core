import { useSyncExternalStore } from 'react';

import type { PrintPage as CanvasPage } from '../canvas/io/printedFrames.tsx';
import { canvasKind, type TabFile as FileRecord } from '../workbook/files.ts';
import { currentEditor, type EditorInstance, instanceOf, useEditorInstance } from '../host.tsx';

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

/** One editor's PDF being made (`pdfJobsOf`): each editor on a page makes its own. */
export class PdfJobs {
  #job: PdfJob | undefined;
  readonly #listeners = new Set<() => void>();
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  readonly get = (): PdfJob | undefined => this.#job;
  readonly set = (next: PdfJob | undefined) => {
    this.#job = next;
    for (const listener of this.#listeners) listener();
  };
}

/** `editor`'s PDF being made. */
export function pdfJobsOf(editor: Pick<EditorInstance, 'instances'>): PdfJobs {
  return instanceOf(editor, PdfJobs, () => new PdfJobs());
}

/** This editor's PDF being made. */
export function usePdfJobs(): PdfJobs {
  return pdfJobsOf(useEditorInstance());
}

/** Starts the PDF of these tabs, in tab order. */
export function startPdf(
  book: string,
  name: string,
  back: string,
  tabs: readonly FileRecord[],
  canvases: ReadonlyMap<string, readonly CanvasPage[]>,
  /** The editor that makes it: by default the one the person works in. */
  editor: EditorInstance = currentEditor(),
) {
  const docs = tabs
    .filter((t) => !t.sheet && !canvasKind(t.kind) && t.kind !== 'slides')
    .map((t) => t.id);
  // The document showing is laid out first: it is already drawn.
  const ordered = docs.includes(back) ? [back, ...docs.filter((d) => d !== back)] : docs;
  pdfJobsOf(editor).set({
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
  const jobs = usePdfJobs();
  return useSyncExternalStore(jobs.subscribe, () => jobs.get() !== undefined);
}

/** Whether this document's print pages are wanted now, drawn off screen to be kept. */
export function usePdfCapture(id: string | undefined): boolean {
  const jobs = usePdfJobs();
  return useSyncExternalStore(jobs.subscribe, () => {
    const job = jobs.get();
    return id !== undefined && job?.phase === 'preparing' && job.docs[job.at] === id;
  });
}
