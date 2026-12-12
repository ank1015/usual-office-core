// The device's database (IndexedDB v3): separated, indexed object stores so the list, metadata
// updates, active chunked binary checkpoints, logs, versions, and assets never scan or rewrite
// unrelated data.

import type { Accepted } from '@usual-office/core/backend';

export const DB_VERSION = 3;

export const WORKBOOKS = 'workbooks';
export const CHECKPOINTS = 'checkpoints';
export const CHUNKS = 'chunks';
export const LOGS = 'logs';
export const VERSIONS = 'versions';
export const ASSETS = 'assets';

export const BY_BOOK = 'by_book';
export const BY_OWNER = 'by_owner';

export const ALL_STORES = [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS] as const;

/** v2's per-tab metadata, dropped in v3: the book record has it all. */
const V2_TABS = 'tabs';

/**
 * Brings the database from version `from` to `DB_VERSION`, inside the upgrade's transaction:
 * - v1 → v2: v1's monolithic `documents` store gives way to the indexed stores (a clean break).
 * - v2 → v3: the `tabs` store goes (the book record lists the tabs), and the grids' Show Changes,
 *   kept newest first in v2, are kept latest last as every other content's are.
 */
export function upgrade(db: IDBDatabase, from: number, tx?: IDBTransaction | null): void {
  if (from < 2) {
    if (db.objectStoreNames.contains('documents')) db.deleteObjectStore('documents');
    if (!db.objectStoreNames.contains(WORKBOOKS))
      db.createObjectStore(WORKBOOKS, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(CHECKPOINTS)) {
      const checkpoints = db.createObjectStore(CHECKPOINTS, { keyPath: 'id' });
      checkpoints.createIndex(BY_BOOK, 'book', { unique: false });
    }
    if (!db.objectStoreNames.contains(CHUNKS)) {
      const chunks = db.createObjectStore(CHUNKS, { keyPath: 'id' });
      chunks.createIndex(BY_OWNER, 'owner', { unique: false });
      chunks.createIndex(BY_BOOK, 'book', { unique: false });
    }
    if (!db.objectStoreNames.contains(LOGS)) {
      const logs = db.createObjectStore(LOGS, { keyPath: 'id' });
      logs.createIndex(BY_BOOK, 'book', { unique: false });
    }
    if (!db.objectStoreNames.contains(VERSIONS)) {
      const versions = db.createObjectStore(VERSIONS, { keyPath: 'id' });
      versions.createIndex(BY_OWNER, 'owner', { unique: false });
      versions.createIndex(BY_BOOK, 'book', { unique: false });
    }
    if (!db.objectStoreNames.contains(ASSETS)) {
      const assets = db.createObjectStore(ASSETS, { keyPath: 'id' });
      assets.createIndex(BY_BOOK, 'book', { unique: false });
    }
  }
  if (from < 3) {
    if (db.objectStoreNames.contains(V2_TABS)) db.deleteObjectStore(V2_TABS);
    if (from >= 2 && tx) {
      const checkpoints = tx.objectStore(CHECKPOINTS);
      const all: IDBRequest<{ id: string; engine?: string; history?: unknown[] }[]> =
        checkpoints.getAll();
      all.onsuccess = () => {
        for (const record of all.result)
          if (record.engine === 'sheets' && record.history?.length)
            checkpoints.put({ ...record, history: record.history.toReversed() });
      };
    }
  }
}

type LogMessage = { book: string; accepted: Accepted[] };
type Follower = { session: object; listener: (accepted: readonly Accepted[]) => void };

/**
 * One database on the device, by name, and everything kept for it while the page has it open:
 * its connection, whether an upgrade waits on other pages, the page's logs that follow its
 * workbooks, the watchers of its list, and the channels to the device's other pages, named after
 * it. Each backend has its own, so databases of other names are kept apart.
 */
export class Database {
  readonly name: string;
  readonly #factory: () => IDBFactory;
  /** The open connection, so a page being closed can start its last write before it returns. */
  #connected: IDBDatabase | undefined;
  #opening: Promise<IDBDatabase> | undefined;
  #blocked = false;
  readonly #blockedListeners = new Set<() => void>();
  readonly #followers = new Map<string, Set<Follower>>();
  readonly #watchers = new Set<() => void>();
  #logChannel: BroadcastChannel | undefined;
  #listChannel: BroadcastChannel | undefined;

  /** `factory`: where IndexedDB comes from, the page's `indexedDB` by default. */
  constructor(name: string, factory: () => IDBFactory = () => indexedDB) {
    this.name = name;
    this.#factory = factory;
  }

  /** Whether opening waits for other pages to let go of an older version. */
  get upgradeBlocked(): boolean {
    return this.#blocked;
  }

  /** Calls `listener` when `upgradeBlocked` changes. Answers a way to stop. */
  onUpgradeBlocked(listener: () => void): () => void {
    this.#blockedListeners.add(listener);
    return () => {
      this.#blockedListeners.delete(listener);
    };
  }

  #setBlocked(blocked: boolean) {
    if (this.#blocked === blocked) return;
    this.#blocked = blocked;
    for (const listener of this.#blockedListeners) listener();
  }

  #open(): Promise<IDBDatabase> {
    if (this.#opening) return this.#opening;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.#factory().open(this.name, DB_VERSION);
      request.addEventListener('upgradeneeded', (event) =>
        upgrade(request.result, event.oldVersion, request.transaction),
      );
      // Keep this request pending so closing the other tab lets it finish without a retry.
      request.addEventListener('blocked', () => this.#setBlocked(true));
      request.addEventListener('success', () => {
        const db = request.result;
        this.#setBlocked(false);
        // Closed while it opened: the uses waiting start their transactions, then it closes.
        if (this.#opening !== opening) {
          resolve(db);
          queueMicrotask(() => db.close());
          return;
        }
        db.addEventListener('versionchange', () => {
          db.close();
          if (this.#connected !== db) return;
          this.#connected = undefined;
          this.#opening = undefined;
        });
        this.#connected = db;
        resolve(db);
      });
      request.addEventListener('error', () => {
        if (this.#opening === opening) this.#opening = undefined;
        this.#setBlocked(false);
        reject(request.error);
      });
    });
    this.#opening = opening;
    return opening;
  }

  /** Runs `fn` in a transaction over `stores`, answering what it gives once it is complete. */
  run<T>(
    mode: IDBTransactionMode,
    fn: (tx: IDBTransaction) => () => T,
    stores: readonly string[],
    options?: IDBTransactionOptions,
  ): Promise<T> {
    const storeList = [...stores];
    const start = (db: IDBDatabase) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeList, mode, options);
        const result = fn(tx);
        tx.addEventListener('complete', () => resolve(result()));
        tx.addEventListener('abort', () =>
          reject(tx.error ?? new Error('File transaction aborted')),
        );
      });
    return this.#connected ? start(this.#connected) : this.#open().then(start);
  }

  /** Tells this page's logs of `book`, but `from`, of changes it accepted. */
  #tell(book: string, accepted: Accepted[], from?: object) {
    for (const follower of this.#followers.get(book) ?? [])
      if (follower.session !== from) follower.listener(structuredClone(accepted));
  }

  #logs(): BroadcastChannel {
    if (!this.#logChannel) {
      this.#logChannel = new BroadcastChannel(`${this.name}:log`);
      this.#logChannel.addEventListener('message', ({ data }: MessageEvent<LogMessage>) =>
        this.#tell(data.book, data.accepted),
      );
    }
    return this.#logChannel;
  }

  #list(): BroadcastChannel {
    if (!this.#listChannel) {
      this.#listChannel = new BroadcastChannel(`${this.name}:list`);
      this.#listChannel.addEventListener('message', () => {
        for (const watcher of this.#watchers) watcher();
      });
    }
    return this.#listChannel;
  }

  /** Tells this page's logs of `book` but `from`, and the device's other pages, of changes it
   * accepted. */
  told(book: string, accepted: Accepted[], from?: object): void {
    const message: LogMessage = { book, accepted };
    // BroadcastChannel sends only to listeners in this origin.
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    this.#logs().postMessage(message);
    this.#tell(book, accepted, from);
    this.listChanged();
  }

  /** Calls `listener` with the changes `book` accepts here or in another page, but those
   * `session` commits itself. Answers a way to stop. */
  follow(book: string, session: object, listener: Follower['listener']): () => void {
    this.#logs();
    const follower = { session, listener };
    const all = this.#followers.get(book) ?? new Set();
    this.#followers.set(book, all);
    all.add(follower);
    return () => {
      all.delete(follower);
      if (!all.size && this.#followers.get(book) === all) this.#followers.delete(book);
    };
  }

  /** Tells the watchers of the list here and in the device's other pages that it changed. */
  listChanged(): void {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin
    this.#list().postMessage(null);
    for (const watcher of this.#watchers) watcher();
  }

  /** Calls `listener` when the list of workbooks may have changed, here or in another page. */
  watchList(listener: () => void): () => void {
    this.#list();
    this.#watchers.add(listener);
    return () => {
      this.#watchers.delete(listener);
    };
  }

  /** Lets go of the connection and the channels to other pages. A later use opens them again. */
  close(): void {
    this.#connected?.close();
    this.#connected = undefined;
    this.#opening = undefined;
    this.#setBlocked(false);
    this.#logChannel?.close();
    this.#listChannel?.close();
    this.#logChannel = undefined;
    this.#listChannel = undefined;
  }
}

/**
 * Deletes all records in `store` whose index `indexName` equals `key`, inside the open
 * transaction, then calls `then`. Their keys are read first: a cursor would also see, and delete,
 * records put after it was opened.
 */
export function deleteByIndex(
  store: IDBObjectStore,
  indexName: string,
  key: string,
  then?: () => void,
): void {
  const req = store.index(indexName).getAllKeys(IDBKeyRange.only(key));
  req.onsuccess = () => {
    for (const primaryKey of req.result) store.delete(primaryKey);
    then?.();
  };
}

/** Asset record key in `ASSETS`: an asset's bytes are kept once per workbook. */
export const assetKey = (book: string, asset: string) => book + '/picture-asset/' + asset;
/** The checkpoint owner of an engine's content: `<book>/sheets` for the grids, else the tab's ID. */
export const contentKey = (book: string, of: string) => (of === 'sheets' ? book + '/sheets' : of);
/** Workbook key in `WORKBOOKS`. */
export const bookKey = (book: string) => book;
/** Log record key in `LOGS`, ordered lexicographically by revision. */
export const logKey = (book: string, revision: number) =>
  `${book}/log/${String(revision).padStart(12, '0')}`;
/** Every log record of a workbook. */
export const logRange = (book: string) => IDBKeyRange.bound(`${book}/log/`, `${book}/log/\uffff`);
/** Chunk record key in `CHUNKS`. */
export const chunkKey = (owner: string, key: string) => `${owner}/${key}`;
