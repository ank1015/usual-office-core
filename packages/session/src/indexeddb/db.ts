// The device's database (IndexedDB v2): separated, indexed object stores so Home, tab switches,
// metadata updates, active chunked binary checkpoints, logs, versions, and assets never scan
// or rewrite unrelated data.

export const DB_VERSION = 2;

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
export const TABS = 'tabs';
export const CHECKPOINTS = 'checkpoints';
export const CHUNKS = 'chunks';
export const LOGS = 'logs';
export const VERSIONS = 'versions';
export const ASSETS = 'assets';

export const BY_BOOK = 'by_book';
export const BY_OWNER = 'by_owner';

export const ALL_STORES = [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS] as const;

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

function upgrade(db: IDBDatabase, from: number) {
  if (from < 2) {
    // Clean break from v1's monolithic `documents` store to indexed v2 stores.
    if (db.objectStoreNames.contains('documents')) {
      db.deleteObjectStore('documents');
    }
    if (!db.objectStoreNames.contains(WORKBOOKS)) {
      db.createObjectStore(WORKBOOKS, { keyPath: 'id' });
    }
    if (!db.objectStoreNames.contains(TABS)) {
      const tabs = db.createObjectStore(TABS, { keyPath: 'id' });
      tabs.createIndex(BY_BOOK, 'book', { unique: false });
    }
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
}

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = (database?.factory() ?? indexedDB).open(databaseName(), DB_VERSION);
    request.addEventListener('upgradeneeded', (event) => upgrade(request.result, event.oldVersion));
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

/** Deletes all records in `store` whose index `indexName` equals `key`, inside the open tx. */
export function deleteByIndex(store: IDBObjectStore, indexName: string, key: string): void {
  const req = store.index(indexName).openKeyCursor(IDBKeyRange.only(key));
  req.onsuccess = () => {
    const cursor = req.result;
    if (!cursor) return;
    store.delete(cursor.primaryKey);
    cursor.continue();
  };
}

/** Workbook key in `WORKBOOKS`. */
export const bookKey = (book: string) => book;
/** Log record key in `LOGS`, ordered lexicographically by revision. */
export const logKey = (book: string, revision: number) =>
  `${book}/log/${String(revision).padStart(12, '0')}`;
/** Every log record of a workbook. */
export const logRange = (book: string) => IDBKeyRange.bound(`${book}/log/`, `${book}/log/\uffff`);
/** Chunk record key in `CHUNKS`. */
export const chunkKey = (owner: string, key: string) => `${owner}/${key}`;
