// What a hosted build adds to the app (spec/changes "The backend", CHANGE-BACKEND-003). The
// open app has none. A hosted build sets `globalThis.usualOfficePlugins` before the app's
// script runs; the app reads it each time it opens a workbook, so a plugin may finish loading
// later, behind `ready`.

import type { CheckpointDelta } from '@usual-office/core';
import type { Accepted, CommitNote, CommitResult, Content } from '@usual-office/core/backend';
import type { BookValue, Change } from '@usual-office/core/book';
import type { MoveOwn } from '@usual-office/core/copy';

/** One engine's snapshot content from an upstream: JSON, binary checkpoint, or packed UOCK blob. */
export type SnapshotContent = Omit<Content, 'json'> & {
  revision: number;
  json?: string;
  /** Chunked binary checkpoint (`CheckpointDelta`) or packed UOCK `0x01` blob. */
  checkpoint?: Uint8Array | CheckpointDelta;
  /** Alias for a packed UOCK `0x01` binary checkpoint blob (as emitted by `WorkerRuntime`). */
  packed?: Uint8Array;
};

/** A workbook as a log elsewhere keeps it: its latest `revision`, the book at `bookRevision`,
 * each engine's content at its own revision, and the changes after the earliest of those. */
export type Snapshot = {
  revision: number;
  book: BookValue;
  bookRevision: number;
  contents: SnapshotContent[];
  changes: Accepted[];
};

/**
 * The log a workbook's local log follows (CHANGE-BACKEND-003): what it accepts is accepted.
 * The local store keeps a copy of it for the device.
 */
export interface Upstream {
  /** The workbook as the log has it; undefined when it has none by that ID. */
  snapshot(): Promise<Snapshot | undefined>;
  /** Starts the log from a workbook this device has; false when the log has one already. */
  seed(snapshot: Snapshot): Promise<boolean>;
  commit(
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[],
  ): Promise<CommitResult>;
  /** The changes after `revision`; undefined when the log no longer has them all. */
  changesAfter(revision: number): Promise<Accepted[] | undefined>;
  /** Tells of the changes the log accepts, this device's included, in order; changes that
   * come together come in one call. Answers how to stop. */
  follow(listener: (accepted: readonly Accepted[]) => void): () => void;
  /** Asset bytes by their SHA-256 (CHANGE-ASSET-001). */
  assets: {
    has(ids: readonly string[]): Promise<Set<string>>;
    put(asset: string, bytes: Uint8Array): Promise<void>;
    get(asset: string): Promise<Uint8Array | undefined>;
  };
  /** Lets go of it: the workbook is closed here. */
  close(): void;
}

export type Plugins = {
  /** Done once the plugins below are ready to use. */
  ready?: Promise<unknown>;
  /** The log a workbook follows, if any; without one, the device's log is the workbook's. */
  upstream?: (book: string) => Upstream | undefined;
  /** Moves own changes past others' when a copy was behind (CHANGE-LOG-003). */
  move?: MoveOwn;
};

/** The plugins a hosted build set; none in the open app. */
export function plugins(): Plugins {
  return (globalThis as { usualOfficePlugins?: Plugins }).usualOfficePlugins ?? {};
}

let readyPromise: Promise<unknown> | undefined;
let readyDone = false;

/** Waits for `plugins().ready` when present and not yet settled. */
export async function awaitPluginsReady(): Promise<void> {
  const ready = plugins().ready;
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
