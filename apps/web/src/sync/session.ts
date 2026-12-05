// What the spreadsheet editor (`SheetEditor`) sees of a file shared live: between tabs of this
// browser (`tabs.ts`), or with a server (`stored.ts`). A file with neither is edited as it
// always was, with no session.

import type { Envelope, Op, Workbook } from '@usual-office/core';

import type { Pending, Shown } from './device.ts';
import type { PeerStore } from './peers.ts';
import type { PresenceSender } from './presence.ts';

export type SyncState = {
  /**
   * `order`: this tab puts the changes in order, applying and saving every one, its own and
   * other tabs' (as with no session). `device`: its changes go to whoever holds the order.
   */
  role: 'order' | 'device';
  /** Some of its changes are not kept yet: not placed by the order, or not saved here. */
  saving: boolean;
  /** Saving here failed: the next change tries again. */
  failed: boolean;
  /** A newer version of the app changed the workbook: this one must reload to update. */
  update: boolean;
  /** It may only be looked at: shared with this person to view. */
  readOnly: boolean;
  /**
   * A file on the server: whether its changes made here have all reached it (`saved`) or some
   * are still to be sent (`saving`, also while offline). Absent for a file only in this browser.
   */
  cloud?: 'saved' | 'saving' | undefined;
};

/** What a session needs of the editor. */
export interface SyncPort {
  shown: Shown;
  /** The editor's workbook. */
  view: Workbook;
  /** Holding the order: another tab's change, applied and saved; refused, it throws. */
  place(envelope: Envelope): void;
  /**
   * The tab holds the order from now, its stored changes numbered up to `base`; `pending`
   * are its changes on the workbook not placed yet, now placed as its own, after `base`.
   */
  lead(base: number, pending: readonly Pending[]): void;
  /** Resolves once every save asked for so far is done. */
  flushed(): Promise<void>;
}

/** A file on a server: where this tab is, told to the others, and where they are. */
export type PresenceLink = { here: PresenceSender; peers: PeerStore };

export interface Sync {
  readonly state: SyncState;
  /** On a server: who else has the file open, and where. Absent for a file only here. */
  readonly presence?: PresenceLink | undefined;
  subscribe(listener: () => void): () => void;
  /** The editor is there: the session starts. Returns how to stop. */
  attach(port: SyncPort): () => void;
  /** As a device: a change made on the workbook, with what undoes it. */
  made(envelope: Envelope, reverse: Op[]): void;
  /** Holding the order: a change of this tab's own, placed (and being saved). */
  placedHere(envelope: Envelope): void;
  /** Holding the order: the changes up to `seq` are saved. */
  saved(seq: number): void;
  /** The file is closed: once its saves are done, the session ends. */
  leave(): Promise<void>;
  /**
   * On a server: calls `listener` each time this tab learns that the room placed changes, its
   * own or others', with the newest's `seq`. Returns how to stop.
   */
  onPlaced?(listener: (seq: number) => void): () => void;
}
