// What a host gives the session the page opens its workbooks through (spec/changes "The
// backend"): where workbooks are kept, how own changes are moved past others', the author's
// name, and what to do with asset bytes no open workbook shows any more. The open app keeps its
// workbooks in IndexedDB and moves nothing; a hosted build keeps a copy of its own log there
// (`withLocalCache`) and brings its move.

import type { CachingBackend } from '@usual-office/core/backend';

import type { MoveOwn } from './copy.ts';

export type SessionOptions = {
  /** Where the page's workbooks are kept: `indexedDbBackend({ name })`, or a copy of a log
   * elsewhere kept there (`withLocalCache(remote, indexedDbBackend({ name }))`). */
  backend?: CachingBackend | undefined;
  /** Done once `move` is ready to use: a host may finish loading it later. */
  ready?: Promise<unknown> | undefined;
  /** Moves own changes past others' when a copy was behind (CHANGE-LOG-003). */
  move?: MoveOwn | undefined;
  /** The ID changes are made under (CHANGE-ENV-001), the same for one person everywhere: a
   * host with accounts gives theirs. Default: one kept on the device. */
  authorId?: (() => string) | undefined;
  /** The name changes are made under (CHANGE-ENV-001). Default: "You". */
  authorName?: (() => string) | undefined;
  /** Called when workbooks are let go of, with the asset IDs open workbooks still show (none
   * when no workbook is open): a host frees what it made of the others (object URLs). */
  assetsReleased?: ((live: ReadonlySet<string> | undefined) => void) | undefined;
};

let current: SessionOptions = {};

/** Sets the session's options; those not given keep their value. */
export function configure(options: SessionOptions): void {
  current = { ...current, ...options };
}

/** The session's options. */
export function sessionOptions(): SessionOptions {
  return current;
}

let readyPromise: Promise<unknown> | undefined;
let readyDone = false;

/** Waits for `sessionOptions().ready` when present and not yet settled. */
export async function awaitReady(): Promise<void> {
  const ready = current.ready;
  if (!ready) return;
  if (readyPromise === ready && readyDone) return;
  readyPromise = ready;
  readyDone = false;
  try {
    await ready;
  } finally {
    if (readyPromise === ready) readyDone = true;
  }
}
