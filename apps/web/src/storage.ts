// The local document database is versioned independently of native document files.
export type FileRecord = {
  book: string;
  bookName: string;
  tab: number;
  id: string;
  name: string;
  content: string;
  importNote?: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};
/** One edit in Show Changes: what it did, where, who made it, and how many in a run. */
export type HistoryEntry = {
  at: number;
  action: string;
  paragraph?: string | undefined;
  author?: string | undefined;
  count?: number;
};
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
  if (file?.book) {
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
  // A closing page may never see the transaction complete. Later readers queue behind it. The
  // notice says what metadata was written, so a tab that changed it a moment ago can repair it.
  announce(id, record.updatedAt, {
    closing: {
      bookName: record.bookName,
      tab: record.tab,
      name: record.name,
      importNote: !!record.importNote,
    },
  });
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
    return () => (request.result as StoredDocument[]).filter((file) => file.book);
  });
}

type Metadata = Partial<Pick<FileRecord, 'name' | 'bookName' | 'tab'>>;
type Change = Metadata & { book?: string; deleted?: true; noteDismissed?: true };
type SaveNotice = Metadata & {
  book?: string;
  file: string;
  updatedAt: number;
  /** Set when the file was deleted. */
  deleted?: true;
  /** Set by a closing page's write, which could not read the record first: what it wrote. */
  closing?: Metadata & { name: string; importNote: boolean };
};
const listeners = new Set<(notice: SaveNotice) => void>();
let channel: BroadcastChannel | undefined;

/**
 * Metadata this tab changed in the last few seconds. A page closing in another tab writes the
 * record as it last knew it; if that write lands just after this tab's change, its notice comes
 * here and this tab writes the change again.
 */
const changed = new Map<string, Change & { at: number }>();
const REPAIR_WINDOW = 10_000;
function noteChange(id: string, what: Change) {
  const now = Date.now(),
    last = changed.get(id);
  changed.set(id, { ...(last && now - last.at < REPAIR_WINDOW ? last : {}), ...what, at: now });
}
function repair(notice: SaveNotice) {
  const mine = changed.get(notice.file);
  if (!mine || Date.now() - mine.at > REPAIR_WINDOW || !notice.closing) return;
  if (mine.deleted) {
    void deleteFile(notice.file, mine.book).catch(() => undefined);
    return;
  }
  const metadata: Metadata = {};
  if (mine.name !== undefined && mine.name !== notice.closing.name) metadata.name = mine.name;
  if (mine.bookName !== undefined && mine.bookName !== notice.closing.bookName)
    metadata.bookName = mine.bookName;
  if (mine.tab !== undefined && mine.tab !== notice.closing.tab) metadata.tab = mine.tab;
  const note = mine.noteDismissed && notice.closing.importNote;
  if (!Object.keys(metadata).length && !note) return;
  void changeFile(notice.file, (file, tx) => {
    Object.assign(file, metadata);
    if (note) delete file.importNote;
    tx.objectStore(FILES).put(file);
    return file;
  })
    .then((file) => {
      if (file) announce(file.id, file.updatedAt, { book: file.book, ...metadata });
    })
    .catch(() => undefined);
}

function saves() {
  if (!channel) {
    channel = new BroadcastChannel('usual-office-document-saves');
    channel.addEventListener('message', ({ data }: MessageEvent<SaveNotice>) => {
      // A newer rename or delete elsewhere replaces this tab's own.
      const record = known.get(data.file);
      if (data.deleted) {
        changed.delete(data.file);
        known.delete(data.file);
      } else if (!data.closing) {
        const mine = changed.get(data.file);
        for (const key of ['name', 'bookName', 'tab'] as const) {
          if (data[key] === undefined) continue;
          if (mine) delete mine[key];
          if (record) Object.assign(record, { [key]: data[key] });
        }
      }
      if (known.has(data.file)) refresh(data.file);
      repair(data);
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
function announce(file: string, updatedAt: number, extra?: Omit<SaveNotice, 'file' | 'updatedAt'>) {
  const notice: SaveNotice = { file, updatedAt, ...extra };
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
        if (request.result?.book) result = change(request.result, tx);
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
    return () => (req.result?.book ? req.result : undefined);
  });
}
export async function openFile(book: string, id: string) {
  return changeFile(id, (file, tx) => {
    if (file.book !== book) return undefined;
    file.lastOpenedAt = Date.now();
    tx.objectStore(FILES).put(file);
    return file as StoredDocument;
  });
}
export function workbookDocuments<T extends FileRecord>(files: T[], book: string) {
  return files.filter((f) => f.book === book).toSorted((a, b) => a.tab - b.tab);
}

export function recentWorkbooks(files: FileRecord[]) {
  const recent = new Map<string, FileRecord>();
  for (const file of files.toSorted((a, b) => lastOpened(b) - lastOpened(a) || a.tab - b.tab)) {
    if (!recent.has(file.book)) recent.set(file.book, file);
  }
  return [...recent.values()];
}

function newRecord(
  book: string,
  bookName: string,
  name: string,
  content: string,
  importNote?: string,
): StoredDocument {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    book,
    bookName,
    name,
    tab: 0,
    content,
    ...(importNote && { importNote }),
    createdAt: now,
    updatedAt: now,
    lastOpenedAt: now,
  };
}

export async function createWorkbook(content: string, importedName?: string, note?: string) {
  const file = newRecord(
    crypto.randomUUID(),
    importedName || 'Untitled workbook',
    importedName || 'Document 1',
    content,
    note,
  );
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).add(file);
    return () => undefined;
  });
  announce(file.id, file.updatedAt, { book: file.book });
  return file;
}

// Read membership, validate names/order and commit all affected records together.
// Deliver notices only after commit, so every observer sees the complete change.
async function editWorkbook<T>(
  book: string,
  edit: (
    docs: StoredDocument[],
    put: (doc: StoredDocument, fields?: Metadata) => void,
    remove: (doc: StoredDocument) => void,
  ) => T,
) {
  const notices: (SaveNotice & { book: string })[] = [];
  const records = new Map<string, StoredDocument | undefined>();
  let failure: unknown;
  const committed = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const req: IDBRequest<StoredDocument[]> = store.getAll();
    let result: T;
    req.onsuccess = () => {
      try {
        const docs = workbookDocuments(req.result, book);
        if (!docs.length) throw new Error('Workbook not found.');
        result = edit(
          docs,
          (doc, fields = {}) => {
            Object.assign(doc, fields, { updatedAt: Date.now() });
            store.put(doc);
            records.set(doc.id, doc);
            notices.push({ file: doc.id, book: doc.book, updatedAt: doc.updatedAt, ...fields });
          },
          (doc) => {
            store.delete(doc.id);
            records.set(doc.id, undefined);
            notices.push({ file: doc.id, book, updatedAt: Date.now(), deleted: true });
          },
        );
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    return () => result;
  }).catch((error) => {
    throw failure ?? error;
  });
  for (const [id, record] of records) remember(id, record);
  for (const { file, updatedAt, book: affected, ...fields } of notices) {
    noteChange(file, { book: affected, ...fields });
    announce(file, updatedAt, { book: affected, ...fields });
  }
  return committed;
}
export function renameWorkbook(book: string, bookName: string) {
  return editWorkbook(book, (docs, put) => docs.forEach((doc) => put(doc, { bookName })));
}
export function deleteWorkbook(book: string) {
  return editWorkbook(book, (docs, _put, remove) => docs.forEach(remove));
}
function hasName(docs: FileRecord[], name: string) {
  return docs.some((doc) => doc.name.toLowerCase() === name.toLowerCase());
}
function availableName(docs: FileRecord[], name?: string) {
  if (name && !hasName(docs, name)) return name;
  for (let n = name ? 2 : 1; ; n++) {
    const candidate = name ? name + ' (' + n + ')' : 'Document ' + n;
    if (!hasName(docs, candidate)) return candidate;
  }
}
export function addDocument(book: string, content: string, name?: string, note?: string) {
  return editWorkbook(book, (docs, put) => {
    const file = newRecord(book, found(docs[0]).bookName, availableName(docs, name), content, note);
    // createdAt is the workbook creation time, including after its first document is removed.
    file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
    put(file, { tab: docs.length });
    return file;
  });
}
export function renameDocument(book: string, id: string, name: string) {
  return editWorkbook(book, (docs, put) => {
    if (!name.trim()) return;
    if (
      hasName(
        docs.filter((d) => d.id !== id),
        name,
      )
    )
      throw new Error('There is already a document named ' + name + '.');
    put(found(docs.find((d) => d.id === id)), { name });
  });
}
function reorder(docs: StoredDocument[], put: (doc: StoredDocument, fields: Metadata) => void) {
  docs.forEach((doc, tab) => {
    if (doc.tab !== tab) put(doc, { tab });
  });
}
export function moveDocument(book: string, id: string, to: number) {
  return editWorkbook(book, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    docs.splice(docs.indexOf(doc), 1);
    docs.splice(Math.max(0, to), 0, doc);
    reorder(docs, put);
  });
}
export function duplicateDocument(book: string, id: string) {
  return editWorkbook(book, (docs, put) => {
    const original = found(docs.find((d) => d.id === id));
    const copy = {
      ...original,
      ...newRecord(book, original.bookName, availableName(docs, original.name), original.content),
      createdAt: original.createdAt,
      tab: -1,
    };
    docs.splice(docs.indexOf(original) + 1, 0, copy);
    reorder(docs, put);
    return copy;
  });
}
export function removeDocument(book: string, id: string) {
  return editWorkbook(book, (docs, put, remove) => {
    if (docs.length === 1) throw new Error('A workbook needs at least one document.');
    const doc = found(docs.find((d) => d.id === id));
    remove(doc);
    const remaining = docs.filter((d) => d.id !== id);
    reorder(remaining, put);
    // Deleting the final tab changes the workbook even when no surviving tab moved.
    if (doc === docs.at(-1)) put(found(remaining[0]));
  });
}
export function copyWorkbook(book: string, active: string) {
  return editWorkbook(book, (docs, put) => {
    const newBook = crypto.randomUUID();
    const ids = new Map(docs.map((doc) => [doc.id, crypto.randomUUID()]));
    for (const doc of docs) {
      const content = JSON.stringify(
        JSON.parse(doc.content, (key, value) => {
          if (key === 'link' && value?.file === book)
            return { ...value, file: newBook, part: ids.get(value.part) ?? value.part };
          return value;
        }),
      );
      put({
        ...doc,
        id: found(ids.get(doc.id)),
        book: newBook,
        bookName: 'Copy of ' + doc.bookName,
        createdAt: Date.now(),
        content,
      });
    }
    return { book: newBook, id: found(ids.get(active)) };
  });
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
  noteChange(id, { noteDismissed: true });
  return changeFile(id, (file, tx) => {
    delete file.importNote;
    tx.objectStore(FILES).put(file);
  });
}
async function deleteFile(id: string, book: string | undefined) {
  known.delete(id);
  noteChange(id, { deleted: true });
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).delete(id);
    return () => undefined;
  });
  announce(id, Date.now(), { ...(book && { book }), deleted: true });
}
