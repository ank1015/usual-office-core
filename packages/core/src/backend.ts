// What the app keeps a workbook through (spec/changes "The backend", decision 0038). The app
// commits each change to the workbook's log and follows the changes others commit. The local
// backend keeps the log on the device; the hosted version brings its own.

import type { BookValue, Change } from './book.ts';

/** A workbook as a list shows it, without its content. */
export type WorkbookSummary = {
  id: string;
  name: string;
  revision: number;
  createdAt: number;
  updatedAt: number;
  openedAt?: number;
};

/** One engine's content at a revision: a document, the grids, a canvas or HTML tab. */
export type Content = {
  /** A tab's ID, or `sheets` for the grids every sheet tab shares. */
  of: string;
  json: string;
};

/** A workbook as opened: its book and content at `revision`, then the changes after it. */
export type Opened = {
  revision: number;
  book: BookValue;
  contents: Content[];
  changes: Accepted[];
};

/** A change in the log, with the revision it was given (CHANGE-LOG-001). */
export type Accepted = { revision: number; change: Change };

/** What the app shows of a commit, beside the change; no engine reads it (CHANGE-LOG-002). */
export type CommitNote = { history?: { tab: string; entries: unknown[] }[] };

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
export interface AssetStore {
  /** Keeps the bytes; answers their ID. */
  put(bytes: Uint8Array): Promise<string>;
  get(id: string): Promise<Uint8Array | undefined>;
  has(ids: readonly string[]): Promise<Set<string>>;
}

/** One open copy of a workbook. */
export interface WorkbookSession extends AsyncDisposable {
  readonly id: string;
  open(): Promise<Opened>;
  /** Commits `changes`, made in order at `revision` (CHANGE-LOG-002). */
  commit(revision: number, changes: Change[], note?: CommitNote): Promise<CommitResult>;
  /** The accepted changes after `revision`; `undefined` if they were folded away. */
  changesAfter(revision: number): Promise<Accepted[] | undefined>;
  /** Called with each change others accept, in order (CHANGE-LOG-004). */
  follow(listener: (accepted: Accepted) => void): () => void;
  readonly assets: AssetStore;
  /** For a backend without engines of its own: a copy at `revision` gives its content there, to
   * fold the changes up to it (CHANGE-LOG-006). A backend that folds by itself leaves it out. */
  fold?(revision: number, book: BookValue, contents: Content[]): Promise<void>;
}

export interface Backend {
  workbooks(): Promise<WorkbookSummary[]>;
  /** Creates a workbook at revision 0 from its book and content. */
  create(id: string, book: BookValue, contents: Content[]): Promise<WorkbookSummary>;
  delete(id: string): Promise<void>;
  session(id: string): WorkbookSession;
}
