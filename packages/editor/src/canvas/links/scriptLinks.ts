// The editor's end of a page's `usual.links` (HTML-DATA-002): a frame's runtime asks for a text
// form's value once or to watch it; the app's resolver answers, read-only. Each new document in
// the frame (a reload) starts with no watches.

import { resolver } from '../../dataLinks/resolver.ts';
import type { Resolution } from '../../dataLinks/sources.ts';
import { referenceFromText, TextReferenceError } from '../../dataLinks/textReference.ts';
import { workbookOf } from '../assets/workbook.ts';
import type { FrameBus } from '../frames/bus.ts';
import type { CanvasSession } from '../session.ts';
import { errorText } from './logic.ts';

/** A value a page may read: at most this many table cells, or characters of text. */
const MAX_CELLS = 100_000;
const MAX_TEXT = 1_000_000;
const MAX_WATCHES = 200;
const MAX_REFERENCE = 1000;

type Ask = { op?: unknown; id?: unknown; reference?: unknown };
type Answer = { value?: unknown; error?: { code: string; message: string } };

/** Why a value is too large for a page, if it is. */
function tooLarge(value: unknown): string | undefined {
  const v = value as {
    type?: string;
    rows?: unknown[][];
    columns?: unknown[];
    paragraphs?: { text?: string }[];
  } | null;
  if (v?.type === 'table') {
    const cells =
      (v.rows?.length ?? 0) * Math.max(v.columns?.length ?? 0, v.rows?.[0]?.length ?? 0);
    if (cells > MAX_CELLS)
      return `It has ${cells.toLocaleString()} cells; a page reads at most 100,000.`;
  }
  if (v?.type === 'text') {
    const length = (v.paragraphs ?? []).reduce((n, p) => n + (p.text?.length ?? 0), 0);
    if (length > MAX_TEXT) return 'Its text is over 1 MB; a page reads at most 1 MB.';
  }
  return undefined;
}

function answerOf(text: string, r: Resolution): Answer {
  if (r.error) {
    const code = String(r.error);
    return { error: { code, message: errorText(code, r.shown ?? text) ?? text } };
  }
  const large = tooLarge(r.value);
  if (large) return { error: { code: 'too_large', message: large } };
  return { value: r.value ?? null };
}

function failure(error: unknown): Answer {
  if (error instanceof TextReferenceError)
    return { error: { code: error.code, message: error.message } };
  return {
    error: { code: 'unknown', message: error instanceof Error ? error.message : String(error) },
  };
}

/** Answers `bus`'s frame's `usual.links`; returns the stop. */
export function serveScriptLinks(session: CanvasSession, bus: FrameBus): () => void {
  const watches = new Map<number, () => void>();
  const stopAll = () => {
    for (const stop of watches.values()) stop();
    watches.clear();
  };
  const send = (id: number, answer: Answer) => {
    bus.send({ type: 'uo:links-value', id, ...answer });
  };
  const lookup = (text: string) => {
    const workbook = workbookOf(session);
    if (!workbook) throw new TextReferenceError('missingFile', 'This page is not in a workbook.');
    const tabs = workbook.docs.filter((d) => d.id !== workbook.tab && !d.hidden);
    return referenceFromText(text, workbook.book, tabs);
  };
  const consumer = () => workbookOf(session)?.tab;

  const ask = ({ op, id, reference }: Ask) => {
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) return;
    if (op === 'unwatch') {
      watches.get(id)?.();
      watches.delete(id);
      return;
    }
    if (op !== 'get' && op !== 'watch') return;
    if (typeof reference !== 'string' || reference.length > MAX_REFERENCE) {
      send(id, failure(new TextReferenceError('invalid_reference', 'That is not a reference.')));
      return;
    }
    if (op === 'get') {
      void lookup(reference)
        .then((ref) => resolver.get(ref, consumer()))
        .then(
          (r) => send(id, answerOf(reference, r)),
          (e: unknown) => send(id, failure(e)),
        );
      return;
    }
    if (watches.size >= MAX_WATCHES) {
      send(id, {
        error: { code: 'too_many', message: 'A page can watch at most 200 references.' },
      });
      return;
    }
    // Stopped before the names are looked up, it never starts.
    let stop: (() => void) | undefined;
    let stopped = false;
    watches.get(id)?.();
    watches.set(id, () => {
      stopped = true;
      stop?.();
    });
    void lookup(reference).then(
      (ref) => {
        if (stopped) return;
        stop = resolver.watch(ref, (r) => send(id, answerOf(reference, r)), consumer());
      },
      (e: unknown) => {
        if (!stopped) send(id, failure(e));
      },
    );
  };

  const off = [bus.onReady(stopAll), bus.on('uo:links-ask', (m: Ask) => ask(m))];
  // Started again over a document already running (its tab shows again): it asks again.
  bus.send({ type: 'uo:links-again' });
  return () => {
    stopAll();
    for (const f of off) f();
  };
}
