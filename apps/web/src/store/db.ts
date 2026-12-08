// The device's database: one object store of records by ID (storage.ts keeps what they are).
// The local document database is versioned independently of native document files.

const DB_NAME = 'usual-office-documents';
const DB_VERSION = 1;
export const FILES = 'documents';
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

function upgrade(db: IDBDatabase, from: number) {
  if (from === 0) db.createObjectStore(FILES, { keyPath: 'id' });
}
function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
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
  stores = [FILES],
  options?: IDBTransactionOptions,
) {
  const start = (db: IDBDatabase) =>
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode, options);
      const result = fn(tx);
      tx.addEventListener('complete', () => resolve(result()));
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
    });
  return connected ? start(connected) : open().then(start);
}

// A workbook's log beside its records (store/local.ts): `<book>/book` keeps its book model and
// revisions, `<book>/log/<revision>` each accepted change.
export const bookKey = (book: string) => `${book}/book`;
export const logKey = (book: string, revision: number) =>
  `${book}/log/${String(revision).padStart(12, '0')}`;
/** Every log record of a workbook. */
export const logRange = (book: string) => IDBKeyRange.bound(`${book}/log/`, `${book}/log/￿`);
