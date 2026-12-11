// The device's database (IndexedDB v3): separated, indexed object stores so the list, metadata
// updates, active chunked binary checkpoints, logs, versions, and assets never scan or rewrite
// unrelated data.

export const DB_VERSION = 3;

/** The database this page keeps workbooks in, and the IndexedDB it is opened from: one per page
 * (`indexedDbBackend` names it), as a page is one device. */
let database: { name: string; factory: () => IDBFactory } | undefined;

/** Names the page's database. A page keeps one: naming another once it is open is refused. */
export function useDatabase(name: string, factory: () => IDBFactory = () => indexedDB): void {
  if (database && database.name !== name && (connected || opening)) {
    throw new Error(`This page keeps its workbooks in ${database.name}, not ${name}.`);
  }
  database = { name, factory };
}

/** The page's database name; the channels between its pages are named after it. */
export function databaseName(): string {
  if (!database) throw new Error('No database: make the backend with indexedDbBackend({ name }).');
  return database.name;
}

export const WORKBOOKS = 'workbooks';
export const CHECKPOINTS = 'checkpoints';
export const CHUNKS = 'chunks';
export const LOGS = 'logs';
export const VERSIONS = 'versions';
export const ASSETS = 'assets';

export const BY_BOOK = 'by_book';
export const BY_OWNER = 'by_owner';

export const ALL_STORES = [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS] as const;

// The open connection, so a page being closed can start its last write before it returns.
let connected: IDBDatabase | undefined;

/** The open connection, if any: a closing page writes through it without waiting. */
export function connection(): IDBDatabase | undefined {
  return connected;
}
let opening: Promise<IDBDatabase> | undefined;
let upgradeBlocked = false;
const upgradeListeners = new Set<() => void>();

export function isUpgradeBlocked(): boolean {
  return upgradeBlocked;
}

export function subscribeToUpgrade(listener: () => void): () => void {
  upgradeListeners.add(listener);
  return () => upgradeListeners.delete(listener);
}

function setUpgradeBlocked(blocked: boolean) {
  if (upgradeBlocked === blocked) return;
  upgradeBlocked = blocked;
  for (const listener of upgradeListeners) listener();
}

/** Closes any cached connection handle so unit tests can run against a fresh IndexedDB instance. */
export function resetDbForTests(): void {
  connected?.close();
  connected = undefined;
  opening = undefined;
  upgradeBlocked = false;
}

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

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = (database?.factory() ?? indexedDB).open(databaseName(), DB_VERSION);
    request.addEventListener('upgradeneeded', (event) =>
      upgrade(request.result, event.oldVersion, request.transaction),
    );
    // Keep this request pending so closing the other tab lets it finish without a retry.
    request.addEventListener('blocked', () => setUpgradeBlocked(true));
    request.addEventListener('success', () => {
      const db = request.result;
      db.addEventListener('versionchange', () => {
        db.close();
        connected = undefined;
        opening = undefined;
      });
      setUpgradeBlocked(false);
      connected = db;
      resolve(db);
    });
    request.addEventListener('error', () => {
      opening = undefined;
      setUpgradeBlocked(false);
      reject(request.error);
    });
  });
  return opening;
}

export function run<T>(
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => () => T,
  stores: readonly string[],
  options?: IDBTransactionOptions,
) {
  const storeList = [...stores];
  const start = (db: IDBDatabase) =>
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeList, mode, options);
      const result = fn(tx);
      tx.addEventListener('complete', () => resolve(result()));
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
    });
  return connected ? start(connected) : open().then(start);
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
