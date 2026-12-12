// Workbooks kept on the device, in IndexedDB (spec/changes "The backend", decision 0038): each
// workbook's log, its engines' checkpoints, versions and asset bytes, in the database the
// backend names. Backends of other names, or over another IndexedDB, keep apart on one page.

import type {
  CachingBackend,
  Content,
  Upstream,
  WorkbookSummary,
} from '@usual-office/core/backend';
import type { BookValue } from '@usual-office/core/book';

import {
  ALL_STORES,
  ASSETS,
  bookKey,
  BY_BOOK,
  CHECKPOINTS,
  CHUNKS,
  Database,
  deleteByIndex,
  LOGS,
  logRange,
  VERSIONS,
  WORKBOOKS,
} from './db.ts';
import {
  isBook,
  LocalSession,
  type BookRecord,
  type CheckpointRecord,
  type ChunkRecord,
  type DeletedBook,
} from './local.ts';

export type IndexedDbOptions = {
  /** The database's name: the app's is `usual-office-documents`. */
  name: string;
  /** Where IndexedDB comes from. Default: the page's `indexedDB`. */
  indexedDB?: () => IDBFactory;
};

const summaryOf = (r: BookRecord): WorkbookSummary => ({
  id: r.id,
  name: r.book.name,
  revision: r.revision,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  openedAt: r.lastOpenedAt,
  ...(r.lastTab !== undefined && { lastTab: r.lastTab }),
  tabs: r.book.tabs.map((t) => ({
    id: t.id,
    name: t.name,
    kind: t.kind,
    ...(t.part && { part: t.part }),
    ...(t.hidden && { hidden: true }),
  })),
});

export class IndexedDbBackend implements CachingBackend {
  readonly #db: Database;

  constructor({ name, indexedDB: factory }: IndexedDbOptions) {
    this.#db = new Database(name, factory);
  }

  /** The database's name. */
  get name(): string {
    return this.#db.name;
  }

  /** Whether the database waits for the device's other pages to close, or reload, before it
   * upgrades: until they do, nothing opens. */
  get upgradeBlocked(): boolean {
    return this.#db.upgradeBlocked;
  }

  /** Calls `listener` when `upgradeBlocked` changes. Answers a way to stop. */
  onUpgradeBlocked(listener: () => void): () => void {
    return this.#db.onUpgradeBlocked(listener);
  }

  /** Lets go of the database's connection and the channels to the device's other pages. Using
   * the backend again opens them again. */
  close(): void {
    this.#db.close();
  }

  /** The workbooks on the device, with when each was last opened here and its tabs. */
  async list(): Promise<WorkbookSummary[]> {
    const records = await this.#db.run(
      'readonly',
      (tx) => {
        const req: IDBRequest<(BookRecord | DeletedBook)[]> = tx.objectStore(WORKBOOKS).getAll();
        return () => req.result;
      },
      [WORKBOOKS],
    );
    return records.filter(isBook).map(summaryOf);
  }

  async create(book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    await new LocalSession(this.#db, book.id).write({
      revision: 0,
      book,
      bookRevision: 0,
      contents: contents.map((c) => ({ ...c, revision: 0 })),
      changes: [],
    });
    const created = (await this.list()).find((w) => w.id === book.id);
    if (!created) throw new Error(`The workbook ${book.id} was not kept.`);
    return created;
  }

  /** Deletes a workbook from every store in one transaction, leaving a tombstone. */
  async delete(id: string): Promise<void> {
    await this.#db.run(
      'readwrite',
      (tx) => {
        for (const store of [CHECKPOINTS, CHUNKS, VERSIONS, ASSETS])
          deleteByIndex(tx.objectStore(store), BY_BOOK, id);
        tx.objectStore(LOGS).delete(logRange(id));
        tx.objectStore(WORKBOOKS).put({
          id: bookKey(id),
          kind: 'book-model',
          deleted: true,
        } satisfies DeletedBook);
        return () => undefined;
      },
      ALL_STORES,
    );
    this.#db.listChanged();
  }

  /** Marks a workbook opened on the device now, showing `tab` (`WorkbookSummary.openedAt`,
   * `lastTab`). */
  async opened(id: string, tab?: string): Promise<void> {
    const changed = await this.#db.run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(bookKey(id));
        let done = false;
        req.onsuccess = () => {
          if (!isBook(req.result)) return;
          workbooks.put({
            ...req.result,
            lastOpenedAt: Date.now(),
            ...(tab !== undefined && { lastTab: tab }),
          });
          done = true;
        };
        return () => done;
      },
      [WORKBOOKS],
    );
    if (changed) this.#db.listChanged();
  }

  /** Calls `listener` when a workbook is created, deleted, changed or opened, by this page or
   * another of the device's. */
  watch(listener: () => void): () => void {
    return this.#db.watchList(listener);
  }

  /** How many bytes a workbook's content takes on the device: its checkpoints and their chunks. */
  async size(id: string): Promise<number> {
    return this.#db.run(
      'readonly',
      (tx) => {
        const checkpoints: IDBRequest<CheckpointRecord[]> = tx
          .objectStore(CHECKPOINTS)
          .index(BY_BOOK)
          .getAll(IDBKeyRange.only(id));
        const chunks: IDBRequest<ChunkRecord[]> = tx
          .objectStore(CHUNKS)
          .index(BY_BOOK)
          .getAll(IDBKeyRange.only(id));
        return () => {
          let bytes = 0;
          for (const cp of checkpoints.result) {
            if (cp.manifest) bytes += cp.manifest.byteLength;
            else if (cp.json) bytes += new Blob([cp.json]).size;
          }
          for (const chunk of chunks.result) bytes += chunk.data.byteLength;
          return bytes;
        };
      },
      [CHECKPOINTS, CHUNKS],
    );
  }

  open(id: string): LocalSession {
    return new LocalSession(this.#db, id);
  }

  cache(id: string, remote: Upstream): LocalSession {
    return new LocalSession(this.#db, id, remote);
  }
}

/** Workbooks kept in the IndexedDB database `name`. */
export function indexedDbBackend(options: IndexedDbOptions): IndexedDbBackend {
  return new IndexedDbBackend(options);
}
