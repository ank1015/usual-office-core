// The local document database is versioned independently of native document files.
export type FileRecord = {
  id: string;
  name: string;
  content: string;
  importNote?: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};
export type HistoryEntry = { at: number; action: string };
export type StoredDocument = FileRecord & { history?: HistoryEntry[] };
const DB_NAME = 'usual-office-documents';
const DB_VERSION = 2;
// During page teardown a second read callback may never run. A committed checkpoint
// contains only content fields, leaving concurrent renames and file deletion intact.
const PENDING = 'pendingSaves';
type PendingSave = Pick<FileRecord, 'id' | 'content' | 'updatedAt'> & { history: HistoryEntry[] };
let connected: IDBDatabase | undefined;
const FILES = 'documents';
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
  if (from < 2) db.createObjectStore(PENDING, { keyPath: 'id' });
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

function run<T>(mode: IDBTransactionMode, fn: (tx: IDBTransaction) => () => T, stores = [FILES]) {
  const start = (db: IDBDatabase) =>
    new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = fn(tx);
      tx.addEventListener('complete', () => resolve(result()));
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
    });
  return connected ? start(connected) : open().then(start);
}

function recovered(file: StoredDocument | undefined, pending: PendingSave | undefined) {
  if (file && pending)
    Object.assign(file, {
      content: pending.content,
      history: pending.history,
      updatedAt: Math.max(file.updatedAt, pending.updatedAt),
    });
  return file;
}

/** Queue all requests and commit before returning from visibilitychange/pagehide. */
export function checkpointSave(id: string, content: string, history: HistoryEntry[]) {
  if (!connected) return false;
  const tx = connected.transaction(PENDING, 'readwrite', { durability: 'strict' });
  const updatedAt = Date.now();
  tx.objectStore(PENDING).put({ id, content, history, updatedAt } satisfies PendingSave);
  tx.commit();
  // A closing page might never receive the completion callback. Subsequent readers
  // queue behind this transaction and can already recover its committed contents.
  announce(id, updatedAt);
  return true;
}

export function lastOpened(file: FileRecord): number {
  return file.lastOpenedAt ?? file.updatedAt;
}

export function listFiles(): Promise<FileRecord[]> {
  return run(
    'readonly',
    (tx) => {
      const request: IDBRequest<StoredDocument[]> = tx.objectStore(FILES).getAll();
      const staged: IDBRequest<PendingSave[]> = tx.objectStore(PENDING).getAll();
      return () => {
        const records = new Map(request.result.map((f) => [f.id, f]));
        for (const snapshot of staged.result) recovered(records.get(snapshot.id), snapshot);
        return request.result;
      };
    },
    [FILES, PENDING],
  );
}

type SaveNotice = { file: string; updatedAt: number };
const listeners = new Set<(notice: SaveNotice) => void>();
let channel: BroadcastChannel | undefined;
function saves() {
  if (!channel) {
    channel = new BroadcastChannel('usual-office-document-saves');
    channel.addEventListener('message', ({ data }) => {
      for (const f of listeners) f(data);
    });
  }
  return channel;
}
export function watchSaves(f: (notice: SaveNotice) => void) {
  saves();
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
function announce(file: string, updatedAt: number) {
  const notice = { file, updatedAt };
  const broadcasts = saves();
  // BroadcastChannel sends only to listeners in this origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  broadcasts.postMessage(notice);
  for (const f of listeners) f(notice);
}
function found<T>(file: T | undefined): T {
  if (file === undefined) throw new Error('There is no such file.');
  return file;
}

/** Read and update the selected fields in one IndexedDB transaction. */
function changeFile<T>(id: string, change: (file: FileRecord, tx: IDBTransaction) => T) {
  return run(
    'readwrite',
    (tx) => {
      let result: T | undefined;
      const request: IDBRequest<FileRecord | undefined> = tx.objectStore(FILES).get(id);
      const journal = tx.objectStore(PENDING);
      const staged: IDBRequest<PendingSave | undefined> = journal.get(id);
      staged.addEventListener('success', () => {
        const file = recovered(request.result, staged.result);
        if (file) result = change(file, tx);
        if (staged.result) journal.delete(id);
      });
      return () => result;
    },
    [FILES, PENDING],
  );
}

export function readFile(id: string): Promise<StoredDocument | undefined> {
  return run(
    'readonly',
    (tx) => {
      const req = tx.objectStore(FILES).get(id);
      const staged: IDBRequest<PendingSave | undefined> = tx.objectStore(PENDING).get(id);
      return () => recovered(req.result, staged.result);
    },
    [FILES, PENDING],
  );
}
export async function openFile(id: string) {
  return changeFile(id, (file, tx) => {
    file.lastOpenedAt = Date.now();
    tx.objectStore(FILES).put(file);
    return file as StoredDocument;
  });
}
export async function createDocument(content: string, name: string, importNote?: string) {
  const now = Date.now(),
    file: StoredDocument = {
      id: crypto.randomUUID(),
      name,
      content,
      ...(importNote && { importNote }),
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
    };
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).add(file);
    return () => undefined;
  });
  announce(file.id, file.updatedAt);
  return file;
}
export async function updateFile(id: string, changes: { name: string }) {
  const saved = found(
    await changeFile(id, (file, tx) => {
      Object.assign(file, changes, { updatedAt: Date.now() });
      tx.objectStore(FILES).put(file);
      return file;
    }),
  );
  announce(id, saved.updatedAt);
  return saved;
}
export async function saveDocument(id: string, content: string, history: HistoryEntry[]) {
  const saved = found(
    await changeFile(id, (file, tx) => {
      Object.assign(file, { content, history, updatedAt: Date.now() });
      tx.objectStore(FILES).put(file);
      return file;
    }),
  );
  announce(id, saved.updatedAt);
  return saved;
}
export function dismissImportNote(id: string) {
  return changeFile(id, (file, tx) => {
    delete file.importNote;
    tx.objectStore(FILES).put(file);
  });
}
export async function deleteFile(id: string) {
  await run(
    'readwrite',
    (tx) => {
      tx.objectStore(FILES).delete(id);
      tx.objectStore(PENDING).delete(id);
      return () => undefined;
    },
    [FILES, PENDING],
  );
  announce(id, Date.now());
}
