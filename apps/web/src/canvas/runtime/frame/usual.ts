// `window.usual.links` (HTML-DATA-002): the page's scripts read the workbook's data through the
// editor, by a link's text form. Read-only. Defined before any design script runs; what is asked
// before the editor's port arrives waits and goes when it does.

import { emit } from './channel.ts';

type LinkError = Error & { code: string };
type OnChange = (value: unknown, error?: LinkError) => void;

/** At most this many `get` calls wait for an answer, and this many watches run. */
const MAX_GETS = 50;
const MAX_WATCHES = 200;
const MAX_REFERENCE = 1000;

const PromiseOf = Promise;
const ErrorOf = Error;
const freeze = Object.freeze;
const defineProperty = Object.defineProperty;
const stringify = JSON.stringify;

const gets = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: unknown) => void; reference: string }
>();
const watches = new Map<number, { call: OnChange; reference: string; last?: string }>();
let next = 0;
let ready = false;
let waiting: { op: 'get' | 'watch' | 'unwatch'; id: number; reference?: string }[] = [];

function linkError(code: string, message: string): LinkError {
  const error = new ErrorOf(message) as LinkError;
  error.code = code;
  return error;
}

function ask(op: 'get' | 'watch' | 'unwatch', id: number, reference?: string): void {
  const message = { op, id, ...(reference !== undefined && { reference }) };
  if (ready) emit({ type: 'uo:links-ask', ...message });
  else waiting.push(message);
}

function checked(reference: unknown): string | LinkError {
  if (typeof reference !== 'string' || !reference.trim() || reference.length > MAX_REFERENCE)
    return linkError(
      'invalid_reference',
      "Enter Notes#Bookmark, 'Document name'#Bookmark or Summary!B4:D20.",
    );
  return reference;
}

/** The stop of a watch that never started. */
const noStop = () => undefined;

const links = freeze({
  /** The reference's value now. */
  get(reference: unknown): Promise<unknown> {
    const text = checked(reference);
    if (typeof text !== 'string') return PromiseOf.reject(text);
    if (gets.size >= MAX_GETS)
      return PromiseOf.reject(linkError('too_many', `At most ${MAX_GETS} reads can wait at once.`));
    const id = ++next;
    return new PromiseOf((resolve, reject) => {
      gets.set(id, { resolve, reject, reference: text });
      ask('get', id, text);
    });
  },
  /** Calls `onChange` with the value now and each time it changes; returns the stop. */
  watch(reference: unknown, onChange: unknown): () => void {
    if (typeof onChange !== 'function') throw new TypeError('watch needs a function to call');
    const call = onChange as OnChange;
    const text = checked(reference);
    if (typeof text !== 'string') {
      queueMicrotask(() => call(null, text));
      return noStop;
    }
    if (watches.size >= MAX_WATCHES) {
      const error = linkError('too_many', `A page can watch at most ${MAX_WATCHES} references.`);
      queueMicrotask(() => call(null, error));
      return noStop;
    }
    const id = ++next;
    watches.set(id, { call, reference: text });
    ask('watch', id, text);
    return () => {
      if (watches.delete(id)) ask('unwatch', id);
    };
  },
});

/** Defines `window.usual` (the runtime's first work, before any design script). */
export function installUsual(): void {
  defineProperty(window, 'usual', {
    value: freeze({ links }),
    writable: false,
    configurable: false,
    enumerable: false,
  });
}

/** The editor's port arrived: what was asked before it goes now. */
export function linksReady(): void {
  if (ready) return;
  ready = true;
  const asked = waiting;
  waiting = [];
  for (const message of asked) emit({ type: 'uo:links-ask', ...message });
}

/**
 * The editor's end started again (the tab shows again after being hidden): what is open goes
 * again, and the watches get the values as they are now.
 */
export function linksAgain(): void {
  if (!ready) return;
  for (const [id, get] of gets)
    emit({ type: 'uo:links-ask', op: 'get', id, reference: get.reference });
  for (const [id, watch] of watches)
    emit({ type: 'uo:links-ask', op: 'watch', id, reference: watch.reference });
}

/** A value from the editor: a `get`'s answer, or a watch's value. */
export function linkValue(message: { id: number; value?: unknown; error?: unknown }): void {
  const raw = message.error as { code?: unknown; message?: unknown } | undefined;
  const error = raw
    ? linkError(String(raw.code ?? 'unknown'), String(raw.message ?? raw.code ?? ''))
    : undefined;
  const get = gets.get(message.id);
  if (get) {
    gets.delete(message.id);
    if (error) get.reject(error);
    else get.resolve(message.value ?? null);
    return;
  }
  const watch = watches.get(message.id);
  if (!watch) return;
  // Asked again (the tab shown again), an unchanged value is not passed on.
  const key = error ? `error ${error.code} ${error.message}` : stringify(message.value ?? null);
  if (key === watch.last) return;
  watch.last = key;
  try {
    if (error) watch.call(null, error);
    else watch.call(message.value ?? null);
  } catch (e) {
    // The page's own error, reported as the page's.
    queueMicrotask(() => {
      throw e;
    });
  }
}
