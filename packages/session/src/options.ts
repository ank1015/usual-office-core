// What a host gives the session (spec/changes "The backend", CHANGE-BACKEND-003): the log a
// workbook follows, how own changes are moved past others', the author's name, and what to do
// with asset bytes no open workbook shows any more. The open app gives none of the first two.

import type { Upstream } from '@usual-office/core/backend';

import type { MoveOwn } from './copy.ts';

export type SessionOptions = {
  /** Done once the options below are ready to use: a host may finish setting up later. */
  ready?: Promise<unknown> | undefined;
  /** The log a workbook follows, if any; without one, the device's log is the workbook's. */
  upstream?: ((book: string) => Upstream | undefined) | undefined;
  /** Moves own changes past others' when a copy was behind (CHANGE-LOG-003). */
  move?: MoveOwn | undefined;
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
