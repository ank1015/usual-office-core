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
const DB_VERSION = 1;
const FILES = 'documents';
// The open connection, so a page being closed can start its last write before it returns.
let connected: IDBDatabase | undefined;
// The records this tab opened or changed, as last read or written here, without their
// content: what a write that cannot read first keeps of them.
const known = new Map<string, Omit<StoredDocument, 'content'>>();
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

function remember(id: string, file: StoredDocument | undefined) {
  if (file) {
    const { content: _, ...rest } = file;
    known.set(id, rest);
  } else known.delete(id);
}

/** Another tab changed a file this tab may write while closing: read its record again. */
function refresh(id: string) {
  void run('readonly', (tx) => {
    const req: IDBRequest<StoredDocument | undefined> = tx.objectStore(FILES).get(id);
    return () => {
      if (known.has(id)) remember(id, req.result);
    };
  }).catch(() => known.delete(id));
}

/**
 * Write a file's latest content during page teardown, when a read's callback may never run:
 * the whole record, as this tab last knew it, in one request committed before this returns.
 * Notices from other tabs keep that record current; a file deleted elsewhere is not written.
 */
export function checkpointSave(
  id: string,
  content: string,
  history: HistoryEntry[],
): Promise<void> | undefined {
  const file = known.get(id);
  if (!connected || !file) return undefined;
  const tx = connected.transaction(FILES, 'readwrite', { durability: 'strict' });
  const record: StoredDocument = { ...file, content, history, updatedAt: Date.now() };
  tx.objectStore(FILES).put(record);
  tx.commit();
  remember(id, record);
  // A closing page may never see the transaction complete. Later readers queue behind it.
  announce(id, record.updatedAt);
  return new Promise((resolve, reject) => {
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
  });
}

export function lastOpened(file: FileRecord): number {
  return file.lastOpenedAt ?? file.updatedAt;
}

export function listFiles(): Promise<FileRecord[]> {
  return run('readonly', (tx) => {
    const request = tx.objectStore(FILES).getAll();
    return () => request.result;
  });
}

type SaveNotice = { file: string; updatedAt: number };
const listeners = new Set<(notice: SaveNotice) => void>();
let channel: BroadcastChannel | undefined;
function saves() {
  if (!channel) {
    channel = new BroadcastChannel('usual-office-document-saves');
    channel.addEventListener('message', ({ data }: MessageEvent<SaveNotice>) => {
      if (known.has(data.file)) refresh(data.file);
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
function changeFile<T>(
  id: string,
  change: (file: FileRecord, tx: IDBTransaction) => T,
  stores?: string[],
) {
  return run(
    'readwrite',
    (tx) => {
      let result: T | undefined;
      const request: IDBRequest<StoredDocument | undefined> = tx.objectStore(FILES).get(id);
      request.addEventListener('success', () => {
        if (request.result !== undefined) result = change(request.result, tx);
        remember(id, request.result);
      });
      return () => result;
    },
    stores,
  );
}

export function readFile(id: string): Promise<StoredDocument | undefined> {
  return run('readonly', (tx) => {
    const req = tx.objectStore(FILES).get(id);
    return () => req.result;
  });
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
  remember(file.id, file);
  announce(file.id, file.updatedAt);
  return file;
}
export async function updateFile(id: string, changes: { name: string }) {
  // A closing save that starts before this completes writes the new name too.
  const record = known.get(id);
  if (record) known.set(id, { ...record, ...changes });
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
  const record = known.get(id);
  if (record) {
    const { importNote: _, ...rest } = record;
    known.set(id, rest);
  }
  return changeFile(id, (file, tx) => {
    delete file.importNote;
    tx.objectStore(FILES).put(file);
  });
}
export async function deleteFile(id: string) {
  known.delete(id);
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).delete(id);
    return () => undefined;
  });
  announce(id, Date.now());
}
