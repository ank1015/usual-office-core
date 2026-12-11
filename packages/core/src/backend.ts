// What the app keeps a workbook through (spec/changes "The backend", decision 0038). The app
// commits each change to the workbook's log and follows the changes others commit. The local
// backend keeps the log on the device; the hosted version brings its own.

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

/** One open copy of a workbook. */
export interface WorkbookSession extends AsyncDisposable {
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
   * call, so a copy moves its own past all of them at once (CHANGE-LOG-004). */
  follow(listener: (accepted: readonly Accepted[]) => void): () => void;
  readonly assets: BackendAssets;
  /** For a backend without engines of its own: a copy gives engines' content at `revision`, to
   * fold the changes up to it into them (CHANGE-LOG-006). The book is the content of `book`. A
   * backend that folds by itself leaves it out. */
  fold?(revision: number, contents: Content[]): Promise<void>;
}

export interface Backend {
  workbooks(): Promise<WorkbookSummary[]>;
  /** Creates a workbook at revision 0 from its book and content. */
  create(book: BookValue, contents: Content[]): Promise<WorkbookSummary>;
  delete(id: string): Promise<void>;
  session(id: string): WorkbookSession;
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
