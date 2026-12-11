// Workbooks kept on the device, in IndexedDB (spec/changes "The backend", decision 0038): each
// workbook's log, its engines' checkpoints, versions and asset bytes, in the database the
// backend names. A page keeps one database, as a page is one device.

import type {
  CachingBackend,
  Content,
  Upstream,
  WorkbookSummary,
} from '@usual-office/core/backend';
import type { BookValue } from '@usual-office/core/book';

import { run, useDatabase, WORKBOOKS } from './db.ts';
import { isBook, LocalSession, type BookRecord, type DeletedBook } from './local.ts';
import { deleteWorkbook } from './storage.ts';

export type IndexedDbOptions = {
  /** The database's name: the app's is `usual-office-documents`. */
  name: string;
  /** Where IndexedDB comes from. Default: the page's `indexedDB`. */
  indexedDB?: () => IDBFactory;
};

export class IndexedDbBackend implements CachingBackend {
  readonly name: string;

  constructor({ name, indexedDB: factory }: IndexedDbOptions) {
    this.name = name;
    useDatabase(name, factory);
  }

  async list(): Promise<WorkbookSummary[]> {
    const records = await run(
      'readonly',
      (tx) => {
        const req: IDBRequest<(BookRecord | DeletedBook)[]> = tx.objectStore(WORKBOOKS).getAll();
        return () => req.result;
      },
      [WORKBOOKS],
    );
    return records.filter(isBook).map((r) => ({
      id: r.id,
      name: r.book.name,
      revision: r.revision,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }));
  }

  async create(book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    await new LocalSession(book.id).write({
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

  async delete(id: string): Promise<void> {
    await deleteWorkbook(id);
  }

  open(id: string): LocalSession {
    return new LocalSession(id);
  }

  cache(id: string, remote: Upstream): LocalSession {
    return new LocalSession(id, remote);
  }
}

/** Workbooks kept in the IndexedDB database `name`. */
export function indexedDbBackend(options: IndexedDbOptions): IndexedDbBackend {
  return new IndexedDbBackend(options);
}
