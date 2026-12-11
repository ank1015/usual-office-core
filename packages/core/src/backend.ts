// What a workbook is kept through (spec/changes "The backend", decisions 0038 and 0042): a
// backend lists, creates and deletes workbooks and opens each one's log. A copy commits each
// change to the log and follows the changes others commit. `@usual-office/session` has backends
// in memory and in IndexedDB, and keeps a device's copy of a log elsewhere (`withLocalCache`);
// `@usual-office/core/testing` checks any backend (`testBackend`).

import type { BookValue, Change } from './book.ts';
import type { CheckpointDelta } from './checkpoint.ts';

/** A workbook as a list shows it, without its content. */
export type WorkbookSummary = {
  id: string;
  name: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
};

/** A canvas asset's ID in its canvas, and the asset store's ID of its bytes (CHANGE-ASSET-003). */
export type CanvasAsset = { id: string; asset: string };

/** One engine's content: a document, the grids, a canvas or HTML tab. */
export type Content = {
  /** A tab's ID, or `sheets` for the grids every sheet tab shares. */
  of: string;
  json: string;
  /** Optional binary checkpoint payload (packed blob or chunked delta) alongside JSON. */
  checkpoint?: Uint8Array | CheckpointDelta;
  /** A canvas or HTML tab's content is written without its assets' bytes: each asset, and
   * the asset store's ID of its bytes. */
  assets?: CanvasAsset[];
};

/** A workbook as opened: its book at `bookRevision`, and every change after it. */
export type Opened = {
  /** The latest revision. */
  revision: number;
  book: BookValue;
  bookRevision: number;
  changes: Accepted[];
};

/** A change in the log, with the revision it was given (CHANGE-LOG-001). */
export type Accepted = {
  revision: number;
  change: Change;
  /** The first content of each tab the change adds (CHANGE-BOOK-004). */
  created?: Content[];
  /** What the app shows of it, as its commit gave it (CHANGE-LOG-002). */
  history?: CommitNote['history'];
};

/** What a commit carries beside the change. */
export type CommitNote = {
  /** What the app shows of it in a tab's history; no engine reads it (CHANGE-LOG-002). */
  history?: { tab: string; entries: unknown[] }[];
  /** The first content of each tab the change adds, as it is after the change. */
  created?: Content[];
};

export type CommitResult =
  /** Accepted: the first change's revision, the others' after it. A backend that moved them
   * past others' changes gives them as it put them in the order. */
  | { accepted: number; changes?: Change[] }
  /** Nothing accepted: the changes after the revision the commit was made at. */
  | { behind: Accepted[] }
  /** Nothing accepted, and the changes after that revision were folded away (CHANGE-LOG-006). */
  | { folded: true }
  /** The change does not apply on top. */
  | { refused: { part: number; code: string; message: string } };

/** A workbook's assets by their ID, the SHA-256 of their bytes (CHANGE-BACKEND-002). */
export interface BackendAssets {
  /** Keeps the bytes; answers their ID. */
  put(bytes: Uint8Array): Promise<string>;
  get(id: string): Promise<Uint8Array | undefined>;
  has(ids: readonly string[]): Promise<Set<string>>;
}

/** A workbook's log, opened from a backend: one open copy commits to it and follows it. */
export interface WorkbookLog extends AsyncDisposable {
  readonly id: string;
  open(): Promise<Opened>;
  /** One engine's content and the revision it is at; the changes after it apply to it. */
  content(of: string): Promise<
    | {
        revision: number;
        json: string;
        checkpoint?: Uint8Array | CheckpointDelta;
        assets?: CanvasAsset[];
      }
    | undefined
  >;
  /** Commits `changes`, made in order at `revision` (CHANGE-LOG-002); `notes[i]` goes with
   * `changes[i]`. */
  commit(
    revision: number,
    changes: Change[],
    notes?: (CommitNote | undefined)[],
  ): Promise<CommitResult>;
  /** The accepted changes after `revision`; `undefined` if they were folded away. */
  changesAfter(revision: number): Promise<Accepted[] | undefined>;
  /** Which of these change IDs the log has accepted: for changes a copy kept while its page
   * closed, committed when the workbook is next opened (CHANGE-LOG-011). */
  accepted?(ids: readonly string[]): Promise<Set<string>>;
  /** Called with the changes others accept, in order; changes that come together come in one
   * call, so a copy moves its own past all of them at once (CHANGE-LOG-004). A log may also tell
   * of the changes this copy committed: a follower knows them by their IDs. Answers how to
   * stop. */
  follow(listener: (accepted: readonly Accepted[]) => void): () => void;
  readonly assets: BackendAssets;
  /** For a backend without engines of its own: a copy gives engines' content at `revision`, to
   * fold the changes up to it into them (CHANGE-LOG-006). The book is the content of `book`. A
   * backend that folds by itself leaves it out. */
  fold?(revision: number, contents: Content[]): Promise<void>;
}

/** Where workbooks are kept. */
export interface Backend {
  /** The workbooks it keeps, without their content. */
  list(): Promise<WorkbookSummary[]>;
  /** Creates a workbook at revision 0 from its book and content. */
  create(book: BookValue, contents: Content[]): Promise<WorkbookSummary>;
  delete(id: string): Promise<void>;
  /** The workbook's log. */
  open(id: string): WorkbookLog;
}

/** One engine's snapshot content from an upstream: JSON, binary checkpoint, or packed UOCK blob. */
export type SnapshotContent = Omit<Content, 'json'> & {
  revision: number;
  json?: string;
  /** Chunked binary checkpoint (`CheckpointDelta`) or packed UOCK `0x01` blob. */
  checkpoint?: Uint8Array | CheckpointDelta;
  /** Alias for a packed UOCK `0x01` binary checkpoint blob (as `WorkbookRuntime` packs it). */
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
 * A log a device keeps a copy of (CHANGE-BACKEND-003): what it accepts is accepted. Besides a
 * log's calls, it gives the whole workbook at once, and starts from a workbook a device has.
 */
export interface Upstream extends WorkbookLog {
  /** The workbook as the log has it; undefined when it has none by that ID. */
  snapshot(): Promise<Snapshot | undefined>;
  /** Starts the log from a workbook a device has; false when the log has one already. */
  seed(snapshot: Snapshot): Promise<boolean>;
}

/** A backend whose logs a device can keep a copy of. */
export interface RemoteBackend extends Backend {
  open(id: string): Upstream;
}

/** A backend that can keep a device's copy of a log elsewhere (`withLocalCache`). */
export interface CachingBackend extends Backend {
  /** The workbook's log here, which follows `remote` and commits to it. */
  cache(id: string, remote: Upstream): WorkbookLog;
}
