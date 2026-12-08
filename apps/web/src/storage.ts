import { addAsset, assetBytes, namedAssets } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import { base64 } from './image.ts';
import {
  Workbook,
  type Chart,
  type Op as SheetOp,
  type SummaryItem,
} from '@usual-office/core/sheets';
// The local document database is versioned independently of native document files.
/** A named group of a workbook's documents (DOCS-BOOK-008). */
export type DocGroup = { id: string; name: string };
export type FileRecord = {
  kind?: 'doc' | 'sheet' | 'sheets' | 'canvas' | 'html';
  sheet?: string;
  color?: string | null;
  hidden?: boolean;
  book: string;
  bookName: string;
  tab: number;
  /** The group the document is in; null or absent when it is in none. */
  group?: DocGroup | null;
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
  sheet?: string | undefined;
  range?: string;
  paragraph?: string | undefined;
  author?: string | undefined;
  count?: number;
  sheetCells?: Pick<Extract<SummaryItem, { kind: 'cells' }>, 'cells' | 'count' | 'sheetName'>;
};
export type SheetVersion = { id: string; at: number; content: string };
export type StoredDocument = FileRecord & { history?: HistoryEntry[]; versions?: SheetVersion[] };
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

function run<T>(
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
  updatedAt: number,
): Promise<void> | undefined {
  const file = known.get(id);
  if (!connected || !file) return undefined;
  const tx = connected.transaction(FILES, 'readwrite', { durability: 'strict' });
  const record: StoredDocument = { ...file, content, history, updatedAt };
  tx.objectStore(FILES).put(record);
  keepPictures(tx.objectStore(FILES), record.book, content);
  tx.commit();
  remember(id, record);
  // A closing page may never see the transaction complete. Later readers queue behind it. The
  // notice says what metadata was written, so a tab that changed it a moment ago can repair it.
  announce(id, record.updatedAt, {
    closing: {
      bookName: record.bookName,
      tab: record.tab,
      group: record.group ?? null,
      color: record.color ?? null,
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

function isDocumentKey(key: string): boolean {
  return (
    !key.includes('/canvas-asset/') &&
    !key.includes('/picture-asset/') &&
    !key.endsWith('/sheets') &&
    !key.includes('/sheets/edits/') &&
    !key.includes('/sheets/rejected/') &&
    !key.includes('/sheets/recovered/')
  );
}

/**
 * Reads only the keys matching `includeKey` from `FILES` inside the caller's transaction,
 * avoiding loading binary `canvas-asset` Blobs and unrelated `/sheets` records into memory.
 */
function readStoreRecords(
  store: IDBObjectStore,
  includeKey: (key: string) => boolean,
  onDone: (records: StoredDocument[]) => void,
) {
  const keysReq = store.getAllKeys();
  keysReq.onsuccess = () => {
    const keys = keysReq.result.filter((k): k is string => typeof k === 'string' && includeKey(k));
    if (!keys.length) {
      onDone([]);
      return;
    }
    const ordered: (StoredDocument | undefined)[] = Array.from({ length: keys.length });
    let pending = keys.length;
    keys.forEach((key, i) => {
      const req: IDBRequest<StoredDocument | undefined> = store.get(key);
      req.onsuccess = () => {
        ordered[i] = req.result;
        if (--pending === 0) onDone(ordered.filter((r): r is StoredDocument => r !== undefined));
      };
    });
  };
}

export function listFiles(): Promise<FileRecord[]> {
  return run('readonly', (tx) => {
    let files: FileRecord[] = [];
    readStoreRecords(tx.objectStore(FILES), isDocumentKey, (records) => {
      files = records.filter((file) => file.book && file.kind !== 'sheets');
    });
    return () => files;
  });
}

type Metadata = Partial<Pick<FileRecord, 'name' | 'bookName' | 'tab' | 'group' | 'color'>>;
const sameGroup = (a: DocGroup | null | undefined, b: DocGroup | null | undefined) =>
  (a?.id ?? null) === (b?.id ?? null) && (a?.name ?? null) === (b?.name ?? null);
type Change = Metadata & { book?: string; deleted?: true; noteDismissed?: true };
type SaveNotice = Metadata & {
  remote?: boolean;
  book?: string;
  file: string;
  updatedAt: number;
  /** Set when the file was deleted. */
  deleted?: true;
  /** Set when a canvas tab's content was written (not only its name, place or colour). */
  content?: true;
  /** Set by a closing page's write, which could not read the record first: what it wrote. */
  closing?: Metadata & { name: string; importNote: boolean };
  /** Set when picture records of `book` were deleted: what this page knows of them is stale. */
  pictures?: 'pruned';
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
  if (mine.group !== undefined && !sameGroup(mine.group, notice.closing.group))
    metadata.group = mine.group;
  if (mine.color !== undefined && (mine.color ?? null) !== (notice.closing.color ?? null))
    metadata.color = mine.color;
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
      if (data.pictures && data.book) storedPictures.delete(data.book);
      if (data.deleted) {
        changed.delete(data.file);
        known.delete(data.file);
      } else if (!data.closing) {
        const mine = changed.get(data.file);
        for (const key of ['name', 'bookName', 'tab', 'group'] as const) {
          if (data[key] === undefined) continue;
          if (mine) delete mine[key];
          if (record) Object.assign(record, { [key]: data[key] });
        }
      }
      if (known.has(data.file)) refresh(data.file);
      repair(data);
      for (const f of listeners) f({ ...data, remote: true });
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
  change: (file: StoredDocument, tx: IDBTransaction) => T,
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

export async function readFile(id: string): Promise<StoredDocument | undefined> {
  const sheets = id.endsWith('/sheets');
  const backedUp = sheets && sheetBackupIds(id).length > 0;
  const { file, queued } = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const req: IDBRequest<StoredDocument | undefined> = store.get(id);
    const count = sheets ? store.count(sheetEditRange(id)) : undefined;
    return () => ({ file: req.result?.book ? req.result : undefined, queued: count?.result ?? 0 });
  });
  // Its pictures' bytes, for the engine that opens it (CHANGE-ASSET-001).
  if (file && !canvasKind(file.kind)) await loadPictureAssets(file.book);
  if (file?.kind === 'sheets') {
    // A writer may have closed after committing its queue entry but before folding it in.
    if (queued || backedUp || sheetBackupIds(id).length) return (await saveSheetEdits(id)).record;
    remember(id, file);
  }
  return file;
}
export async function openFile(book: string, id: string) {
  const opened = await changeFile(id, (file, tx) => {
    if (file.book !== book || file.kind === 'sheets' || file.hidden) return undefined;
    file.lastOpenedAt = Date.now();
    tx.objectStore(FILES).put(file);
    return file as StoredDocument;
  });
  // Its pictures' bytes, for the engine that opens it (CHANGE-ASSET-001).
  if (opened && !canvasKind(opened.kind)) await loadPictureAssets(book);
  return opened;
}
export function workbookDocuments<T extends FileRecord>(files: T[], book: string) {
  return files.filter((f) => f.book === book).toSorted((a, b) => a.tab - b.tab);
}

export function recentWorkbooks(files: FileRecord[]) {
  const recent = new Map<string, FileRecord>();
  for (const file of files.toSorted((a, b) => lastOpened(b) - lastOpened(a) || a.tab - b.tab)) {
    if (!file.hidden && file.kind !== 'sheets' && !recent.has(file.book))
      recent.set(file.book, file);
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

export function createWorkbook(content: string, importedName?: string, note?: string) {
  const file = newRecord(
    crypto.randomUUID(),
    importedName || 'Untitled workbook',
    importedName || 'Document 1',
    content,
    note,
  );
  return storeNewWorkbook(file, [file]);
}

export function createSheetWorkbook(content: string, name: string, grids: Workbook) {
  const doc = newRecord(crypto.randomUUID(), name, 'Document 1', content);
  const sheet = found(grids.sheets()[0]);
  const tab: StoredDocument = {
    ...newRecord(doc.book, name, sheet.name, ''),
    kind: 'sheet',
    sheet: sheet.id,
    tab: 1,
    createdAt: doc.createdAt,
  };
  const snapshot: StoredDocument = {
    ...doc,
    id: sheetsId(doc.book),
    name: '',
    tab: -1,
    kind: 'sheets',
    content: grids.toJson(),
  };
  return storeNewWorkbook(tab, [doc, tab, snapshot]);
}

/** A whole workbook as one file (DOCS-BOOK-010). */
export type WorkbookFile = {
  format: 'usual-office-workbook';
  version: 1;
  /** The workbook's ID when it was written, as its links name it. */
  id: string;
  name: string;
  tabs: WorkbookFileTab[];
  sheets: string | null;
  /**
   * The bytes of every picture its documents and sheets name, each once, as base64 by asset
   * ID (CHANGE-ASSET-001). Absent from files written before assets, whose content holds them.
   */
  assets?: Record<string, string>;
};
export type WorkbookFileTab = {
  kind: 'document' | 'sheet' | 'canvas' | 'html';
  id: string;
  name: string;
  group?: DocGroup;
  color?: string;
  hidden?: boolean;
  content?: string;
  sheet?: string;
  /** A canvas tab's native file, with its assets' bytes (CANVAS-IO-011). */
  canvas?: string;
};

/**
 * Whether a tab is kept by the canvas engine: a canvas, or an HTML tab's page canvas
 * (spec/html), whose assets are `canvas-asset` records too.
 */
export function canvasKind(kind: string | undefined): kind is 'canvas' | 'html' {
  return kind === 'canvas' || kind === 'html';
}

/** A canvas tab's native file with its assets' bytes, from its record and asset records. */
async function canvasFileOf(tab: FileRecord): Promise<string> {
  using canvas = Canvas.fromJson(tab.content, await readCanvasAssets(tab.id));
  return canvas.toJson();
}

/** A canvas tab's record content (no asset bytes) and its asset records, from its native file. */
function canvasRecordsOf(json: string, tab: string) {
  using canvas = Canvas.fromJson(json);
  return {
    content: canvas.toJson({ assetData: false }),
    assets: canvas.assets().map((a) => canvasAssetRecord(tab, a.id, canvas.assetBytes(a.id))),
  };
}

/**
 * Every link to this workbook's tabs in this JSON, a document's, the grids' or a canvas's, pointed
 * at the new workbook and its tabs: a reference's `file`, and any `part` naming one of the tabs;
 * in a canvas, a component's library source (`{ kind: 'library', tab }`), a copy's source from
 * this workbook (`{ kind: 'copy', workbook, tab }`) and a snapshot's nested `library: <tab>`.
 */
export function relinked(json: string, from: string, to: string, ids: ReadonlyMap<string, string>) {
  if (!json.includes(from) && ![...ids.keys()].some((id) => json.includes(id))) return json;
  const tab = (id: unknown) => (typeof id === 'string' ? ids.get(id) : undefined);
  return JSON.stringify(
    JSON.parse(json, (_key, value: unknown) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
      const fields = value as {
        file?: unknown;
        part?: unknown;
        kind?: unknown;
        tab?: unknown;
        workbook?: unknown;
        library?: unknown;
        component?: unknown;
      };
      const out: Record<string, unknown> = {};
      const part = tab(fields.part);
      if (part !== undefined) out.part = part;
      if (fields.file === from) out.file = to;
      if (fields.kind === 'library' && tab(fields.tab) !== undefined) out.tab = tab(fields.tab);
      if (fields.kind === 'copy' && fields.workbook === from) {
        out.workbook = to;
        if (tab(fields.tab) !== undefined) out.tab = tab(fields.tab);
      }
      if (typeof fields.component === 'string' && tab(fields.library) !== undefined)
        out.library = tab(fields.library);
      return Object.keys(out).length ? { ...value, ...out } : value;
    }),
  );
}

/** The workbook as one file: its tabs in order, each document's content, and the grids. */
export async function workbookFile(book: string): Promise<WorkbookFile> {
  const tabs = workbookDocuments(await listFiles(), book);
  const first = found(tabs[0]);
  const grids = tabs.some((t) => t.sheet) ? await readFile(sheetsId(book)) : undefined;
  await loadPictureAssets(book);
  const assets = pictureBytes([
    ...tabs.flatMap((t) => (canvasKind(t.kind) || t.sheet ? [] : [t.content])),
    grids?.content ?? '',
  ]);
  return {
    format: 'usual-office-workbook',
    version: 1,
    id: book,
    name: first.bookName,
    tabs: await Promise.all(
      tabs.map(async (t): Promise<WorkbookFileTab> => ({
        kind: canvasKind(t.kind) ? t.kind : t.sheet ? 'sheet' : 'document',
        id: t.id,
        name: t.name,
        ...(t.group && { group: t.group }),
        ...(t.color && { color: t.color }),
        ...(t.hidden && { hidden: true }),
        ...(canvasKind(t.kind)
          ? { canvas: await canvasFileOf(t) }
          : t.sheet
            ? { sheet: t.sheet }
            : { content: t.content }),
      })),
    ),
    sheets: grids?.content ?? null,
    ...(Object.keys(assets).length && { assets }),
  };
}

/** The bytes of the pictures the JSON names that this page has, as base64 by asset ID. */
export function pictureBytes(json: readonly string[]): Record<string, string> {
  return Object.fromEntries(
    namedAssets(json.join('\n')).flatMap((asset) => {
      const bytes = assetBytes(asset);
      return bytes ? [[asset, base64(bytes)]] : [];
    }),
  );
}

/** A new workbook from a workbook file, with its links pointed at its own tabs. */
export function openWorkbookFile(file: WorkbookFile) {
  // The page keeps its pictures' bytes; the new workbook's records get them as it is stored.
  for (const [asset, text] of Object.entries(file.assets ?? {})) {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    if (addAsset(bytes) !== asset) throw new Error('A picture in the file is not its bytes.');
  }
  const book = crypto.randomUUID();
  const ids = new Map(file.tabs.map((t) => [t.id, crypto.randomUUID()]));
  const from = file.id;
  const assets: CanvasAssetRecord[] = [];
  const records: StoredDocument[] = file.tabs.map((t, i) => {
    const id = found(ids.get(t.id));
    let content = t.sheet ? '' : relinked(t.content ?? '', from, book, ids);
    if (canvasKind(t.kind)) {
      const canvas = canvasRecordsOf(relinked(t.canvas ?? '', from, book, ids), id);
      content = canvas.content;
      assets.push(...canvas.assets);
    }
    return {
      ...newRecord(book, file.name, t.name, content),
      id,
      tab: i,
      ...(t.group && { group: t.group }),
      ...(t.color && { color: t.color }),
      ...(t.hidden && !canvasKind(t.kind) && { hidden: true }),
      ...(t.kind === 'sheet' && { kind: 'sheet' as const, sheet: t.sheet }),
      ...(canvasKind(t.kind) && { kind: t.kind }),
    };
  });
  if (file.sheets !== null) {
    const first = found(records[0]);
    records.push({
      ...newRecord(book, file.name, '', relinked(file.sheets, from, book, ids)),
      id: sheetsId(book),
      tab: -1,
      kind: 'sheets',
      createdAt: first.createdAt,
    });
  }
  const active = found(records.find((r) => r.kind !== 'sheets' && !r.hidden) ?? records[0]);
  return storeNewWorkbook(active, records, assets);
}

export async function importExcelWorkbook(
  content: string,
  name: string,
  note?: string,
  destination?: string,
) {
  using imported = Workbook.fromJson(content);
  const ids = new Set(imported.sheets().map((s) => s.id));
  const makeTabs = (
    book: string,
    bookName: string,
    createdAt: number,
    offset: number,
    sheets: ReturnType<Workbook['sheets']>,
  ) => {
    const tabs = sheets
      .filter((s) => ids.has(s.id))
      .map((sheet, i) => ({
        ...newRecord(book, bookName, sheet.name, ''),
        kind: 'sheet' as const,
        sheet: sheet.id,
        hidden: sheet.hidden,
        color: sheet.color,
        tab: offset + i,
        createdAt,
      }));
    const active = found(tabs.find((s) => !s.hidden));
    if (note) active.importNote = note;
    return { tabs, active };
  };
  if (destination) {
    return editWorkbook(destination, (docs, put, _remove, snapshot, grid) => {
      const wb = grid();
      const current = found(docs[0]);
      // A workbook containing only documents has no grids record yet.
      // Use the imported workbook directly unless a document name also needs resolving.
      let merged: string;
      if (snapshot)
        merged = Workbook.appendImported(
          wb.toJson(),
          content,
          docs.map((d) => d.name),
        );
      else {
        for (const sheet of imported.sheets()) {
          if (!hasName(docs, sheet.name)) continue;
          for (let n = 2; ; n++) {
            const suffix = ' (' + n + ')';
            const candidate =
              Array.from(sheet.name)
                .slice(0, 31 - suffix.length)
                .join('') + suffix;
            if (
              !hasName(docs, candidate) &&
              !imported.sheets().some((s) => s.name.toLowerCase() === candidate.toLowerCase())
            ) {
              imported.apply({ type: 'renameSheet', sheet: sheet.id, name: candidate });
              break;
            }
          }
        }
        merged = imported.toJson();
      }
      wb.apply({ type: 'replaceWorkbook', file: merged });
      const { tabs, active } = makeTabs(
        destination,
        current.bookName,
        current.createdAt,
        docs.length,
        wb.sheets(),
      );
      for (const tab of tabs) put(tab);
      return active;
    });
  }
  const book = crypto.randomUUID();
  const { tabs, active } = makeTabs(book, name, Date.now(), 0, imported.sheets());
  const snapshot = {
    ...newRecord(book, name, '', content),
    id: sheetsId(book),
    kind: 'sheets' as const,
    tab: -1,
  };
  return storeNewWorkbook(active, [snapshot, ...tabs]);
}

async function storeNewWorkbook(
  active: StoredDocument,
  records: StoredDocument[],
  assets: readonly CanvasAssetRecord[] = [],
) {
  await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    for (const record of records) store.add(record);
    for (const asset of assets) store.add(asset);
    keepPictures(store, active.book, ...records.map((r) => r.content));
    return () => undefined;
  });
  announce(active.id, active.updatedAt, { book: active.book });
  return active;
}

// Read membership, validate names/order and commit all affected records together.
// Deliver notices only after commit, so every observer sees the complete change.
export const pendingSheetSaves = new Map<string, () => Promise<void>>();

export type TabPosition = Pick<FileRecord, 'id' | 'sheet' | 'tab' | 'group'>;
type GridTabEdit = {
  reverse: SheetOp[];
  before: TabPosition[];
  after: TabPosition[];
  record: StoredDocument;
};
export const gridTabHistory = new Map<string, (edit: GridTabEdit) => void>();
function positions(tabs: FileRecord[]): TabPosition[] {
  return tabs
    .toSorted((a, b) => a.tab - b.tab)
    .map(({ id, sheet, tab, group }) => ({
      id,
      tab,
      ...(sheet && { sheet }),
      ...(group && { group }),
    }));
}

async function editWorkbook<T>(
  book: string,
  edit: (
    docs: StoredDocument[],
    put: (doc: StoredDocument, fields?: Metadata) => void,
    remove: (doc: StoredDocument) => void,
    snapshot: StoredDocument | undefined,
    grid: () => Pick<Workbook, 'sheets' | 'apply' | 'toJson' | 'structureProtected'>,
  ) => T,
  flushSheets = true,
) {
  if (flushSheets) {
    const flush = pendingSheetSaves.get(book);
    if (flush) await flush();
    await readFile(sheetsId(book));
  }
  let history: GridTabEdit | undefined;
  const notices: (SaveNotice & { book: string })[] = [];
  const records = new Map<string, StoredDocument | undefined>();
  let failure: unknown;
  const committed = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const sheetKey = sheetsId(book);
    let result: T;
    readStoreRecords(
      store,
      (k) => isDocumentKey(k) || k === sheetKey,
      (loaded) => {
        try {
          const all = workbookDocuments(loaded, book);
          const docs = all.filter((d) => d.kind !== 'sheets');
          const snapshot = all.find((d) => d.kind === 'sheets');
          const previousOrder = docs.flatMap((d) => d.sheet ?? []);
          let model: Workbook | undefined;
          const before = positions(docs);
          const reverse: SheetOp[] = [];
          function grid() {
            const wb = (model ??= snapshot
              ? Workbook.fromJson(snapshot.content)
              : Workbook.create());
            return {
              structureProtected: () => wb.structureProtected(),
              sheets: () => wb.sheets(),
              toJson: () => wb.toJson(),
              apply: (ops: SheetOp | SheetOp[]) => {
                const applied = wb.apply(ops);
                reverse.unshift(...applied.reverse);
                return applied;
              },
            };
          }
          if (!docs.length) throw new Error('Workbook not found.');
          const put = (doc: StoredDocument, fields: Metadata = {}) => {
            Object.assign(doc, fields, { updatedAt: Date.now() });
            store.put(doc);
            keepPictures(store, doc.book, doc.content);
            records.set(doc.id, doc);
            notices.push({ file: doc.id, book: doc.book, updatedAt: doc.updatedAt, ...fields });
          };
          const remove = (doc: StoredDocument) => {
            store.delete(doc.id);
            if (canvasKind(doc.kind)) store.delete(canvasAssetRange(doc.id));
            if (doc.kind === 'sheets') {
              store.delete(sheetEditRange(doc.id));
              store.delete(sheetEditRange(doc.id, 'rejected'));
              store.delete(sheetEditRange(doc.id, 'recovered'));
            }
            records.set(doc.id, undefined);
            notices.push({ file: doc.id, book, updatedAt: Date.now(), deleted: true });
          };
          try {
            result = edit(docs, put, remove, snapshot, grid);
            const tabs = new Map(docs.map((d) => [d.id, d]));
            for (const [id, record] of records) {
              if (!record) tabs.delete(id);
              else if (record.book === book && record.kind !== 'sheets') tabs.set(id, record);
            }
            const order = [...tabs.values()]
              .toSorted((a, b) => a.tab - b.tab)
              .flatMap((d) => d.sheet ?? []);
            const after = positions([...tabs.values()]);
            const moved = before.some(
              (t) =>
                t.sheet &&
                after.some(
                  (a) => a.id === t.id && (a.tab !== t.tab || a.group?.id !== t.group?.id),
                ),
            );
            if (
              snapshot &&
              (moved || order.length !== previousOrder.length) &&
              grid().structureProtected()
            )
              throw new Error('The workbook structure is protected.');
            if (!order.length && snapshot) remove(snapshot);
            else if (
              order.length &&
              (model || moved || order.some((id, i) => id !== previousOrder[i]))
            ) {
              const wb = grid();
              order.forEach((id, to) => {
                if (wb.sheets()[to]?.id !== id) wb.apply({ type: 'moveSheet', sheet: id, to });
              });
              const record = snapshot ?? {
                ...newRecord(book, found(docs[0]).bookName, '', ''),
                id: sheetsId(book),
                kind: 'sheets' as const,
                tab: -1,
              };
              record.content = wb.toJson();
              put(record);
              if (snapshot && (reverse.length || moved))
                history = { reverse, before, after, record };
            }
          } finally {
            model?.free();
          }
        } catch (error) {
          failure = error;
          tx.abort();
        }
      },
    );
    return () => result;
  }).catch((error) => {
    throw failure ?? error;
  });
  if (history) gridTabHistory.get(book)?.(history);
  for (const [id, record] of records) {
    remember(id, record);
    if (!record && id.endsWith('/sheets')) sheetBackupIds(id).forEach(clearSheetBackup);
  }
  for (const { file, updatedAt, book: affected, ...fields } of notices) {
    noteChange(file, { book: affected, ...fields });
    announce(file, updatedAt, { book: affected, ...fields });
  }
  return committed;
}
export function renameWorkbook(book: string, bookName: string) {
  return editWorkbook(
    book,
    (docs, put, _remove, snapshot) => {
      for (const doc of docs) put(doc, { bookName });
      if (snapshot) put(snapshot, { bookName });
    },
    false,
  );
}
export async function deleteWorkbook(book: string) {
  const deleted = await editWorkbook(book, (docs, _put, remove) => docs.forEach(remove));
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).delete(pictureAssetRange(book));
    return () => undefined;
  });
  storedPictures.delete(book);
  return deleted;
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
export const sheetsId = (book: string) => book + '/sheets';

// Pictures of documents and sheets (CHANGE-ASSET-001): content names each picture's bytes by
// asset ID, and the bytes are a hidden record `{ id, kind: 'picture-asset', asset, bytes }`,
// once per workbook, with no `book`, so lists, menus and routes never see it.

/** A picture's bytes, stored once for its workbook. */
export type PictureAssetRecord = {
  id: string;
  kind: 'picture-asset';
  asset: string;
  bytes: Blob;
};
const pictureAssetId = (book: string, asset: string) => book + '/picture-asset/' + asset;
/** Every picture record of a workbook: ids `<book>/picture-asset/…`. */
function pictureAssetRange(book: string) {
  return IDBKeyRange.bound(book + '/picture-asset/', book + '/picture-asset/\uffff');
}
/** The pictures each workbook has records of, as this page last read or wrote them. */
const storedPictures = new Map<string, Set<string>>();
const loadingPictures = new Map<string, Promise<void>>();

/**
 * Gives the page the bytes of a workbook's pictures before its content is opened: those it
 * does not have yet, as another tab of the browser may have added some since.
 */
export function loadPictureAssets(book: string): Promise<void> {
  let loading = loadingPictures.get(book);
  if (!loading) {
    loading = run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const records: PictureAssetRecord[] = [];
      const keys = store.getAllKeys(pictureAssetRange(book));
      keys.addEventListener('success', () => {
        for (const key of keys.result) {
          const asset = String(key).slice(pictureAssetId(book, '').length);
          if (assetBytes(asset) !== undefined) continue;
          const request: IDBRequest<PictureAssetRecord> = store.get(key);
          request.addEventListener('success', () => records.push(request.result));
        }
      });
      return () => ({ records, keys: keys.result.map(String) });
    })
      .then(async ({ records, keys }) => {
        const stored = storedPictures.get(book) ?? new Set();
        storedPictures.set(book, stored);
        for (const key of keys) stored.add(key.slice(pictureAssetId(book, '').length));
        for (const record of records) addAsset(new Uint8Array(await record.bytes.arrayBuffer()));
      })
      .finally(() => loadingPictures.delete(book));
    loadingPictures.set(book, loading);
  }
  return loading;
}

/**
 * Writes, in the caller's transaction, the bytes of the pictures the JSON names that the
 * workbook has no record of: content is saved naming its pictures, so their bytes are written
 * once, when first saved, and never again with it.
 */
function keepPictures(store: IDBObjectStore, book: string, ...json: (string | undefined)[]) {
  const named = namedAssets(json.join('\n'));
  if (!named.length) return;
  const stored = storedPictures.get(book) ?? new Set<string>();
  storedPictures.set(book, stored);
  const written: string[] = [];
  for (const asset of named) {
    const bytes = stored.has(asset) ? undefined : assetBytes(asset);
    if (!bytes) continue;
    const record: PictureAssetRecord = {
      id: pictureAssetId(book, asset),
      kind: 'picture-asset',
      asset,
      bytes: new Blob([bytes]),
    };
    store.put(record);
    stored.add(asset);
    written.push(asset);
  }
  if (written.length)
    store.transaction.addEventListener('abort', () => {
      for (const asset of written) stored.delete(asset);
    });
}

// Canvas tabs (CANVAS-IO-001): the tab record holds the native file without asset bytes; each
// asset's bytes are a hidden record `{ id, kind: 'canvas-asset', tab, asset, bytes }` with no
// `book`, so lists, menus and routes never see it.

/** A canvas asset's bytes, stored beside its tab. */
export type CanvasAssetRecord = {
  id: string;
  kind: 'canvas-asset';
  tab: string;
  asset: string;
  bytes: Blob;
};
const canvasAssetId = (tab: string, asset: string) => tab + '/canvas-asset/' + asset;
/** Every asset record of a canvas tab: ids `<tab>/canvas-asset/…`. */
function canvasAssetRange(tab: string) {
  return IDBKeyRange.bound(tab + '/canvas-asset/', tab + '/canvas-asset/\uffff');
}

/** "Canvas N" with the smallest N ≥ 1 that no tab of the workbook has, ignoring case. */
export function nextCanvasName(docs: FileRecord[]): string {
  for (let n = 1; ; n++) if (!hasName(docs, 'Canvas ' + n)) return 'Canvas ' + n;
}

/** Adds a canvas tab after the last tab (CANVAS-IO-001). */
export function addCanvas(book: string, content: string) {
  return editWorkbook(book, (docs, put) => {
    const file: StoredDocument = {
      ...newRecord(book, found(docs[0]).bookName, nextCanvasName(docs), content),
      kind: 'canvas',
    };
    file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
    put(file, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
    return file;
  });
}

/** "HTML N" with the smallest N ≥ 1 that no tab of the workbook has, ignoring case. */
export function nextHtmlName(docs: FileRecord[]): string {
  for (let n = 1; ; n++) if (!hasName(docs, 'HTML ' + n)) return 'HTML ' + n;
}

/** A tab name like `name` that no tab of the workbook has: `name`, else `name (2)`, … */
function freeName(docs: FileRecord[], name: string): string {
  if (!hasName(docs, name)) return name;
  for (let n = 2; ; n++) if (!hasName(docs, `${name} (${n})`)) return `${name} (${n})`;
}

/**
 * Adds an HTML tab (HTML-TAB-001): after the last tab, named "HTML N", or after the tab `after`
 * named `name` (made unique) for Open as HTML Tab (HTML-TAB-002). Its asset bytes are written
 * as `canvas-asset` records with it.
 */
export async function addHtmlTab(
  book: string,
  content: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  place?: { after: string; name: string },
) {
  const file = await editWorkbook(book, (docs, put) => {
    const name = place ? freeName(docs, place.name) : nextHtmlName(docs);
    const made: StoredDocument = {
      ...newRecord(book, found(docs[0]).bookName, name, content),
      kind: 'html',
    };
    made.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
    const after = place ? docs.findIndex((d) => d.id === place.after) : -1;
    if (after === -1) {
      put(made, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
      return made;
    }
    // Right after the tab it came from, in its group when it has one.
    const from = found(docs[after]);
    if (from.group) made.group = from.group;
    const order = docs.toSorted((x, y) => x.tab - y.tab);
    order.splice(order.indexOf(from) + 1, 0, made);
    reorder(order, put);
    return made;
  });
  if (assets.size)
    await saveCanvas(file.id, content, [...assets.keys()], (id) => found(assets.get(id)));
  return file;
}

/** A canvas tab's asset bytes, by asset id (or only the requested ids when `only` is given). */
export async function readCanvasAssets(
  tab: string,
  only?: readonly string[],
): Promise<Map<string, Uint8Array>> {
  if (only && only.length === 0) return new Map();
  const records = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    if (!only) {
      const req: IDBRequest<CanvasAssetRecord[]> = store.getAll(canvasAssetRange(tab));
      return () => req.result;
    }
    const reqs = only.map(
      (id) => store.get(canvasAssetId(tab, id)) as IDBRequest<CanvasAssetRecord | undefined>,
    );
    return () => reqs.map((r) => r.result).filter((r): r is CanvasAssetRecord => r !== undefined);
  });
  const entries = await Promise.all(
    records.map(
      async (record) => [record.asset, new Uint8Array(await record.bytes.arrayBuffer())] as const,
    ),
  );
  return new Map(entries);
}

/** The asset ids saved for a canvas tab (the bytes of an asset never change, CANVAS-MODEL-016). */
const savedCanvasAssets = new Map<string, Set<string>>();

/** What a canvas save checks and removes (CANVAS-IO-001, two browser tabs). */
export type CanvasSaveOptions = {
  /**
   * The stored content this save was made from. When the record holds other content (another
   * browser tab saved since), nothing is written and the save says `conflict`.
   */
  base?: string | undefined;
  /** Assets this tab removed since `base`: their records go. No other asset record is removed. */
  removed?: readonly string[] | undefined;
};

/**
 * Saves a canvas tab: its content, and the asset records the content needs that are not stored
 * yet, in one transaction; the records of `removed` assets the content no longer has go.
 */
export async function saveCanvas(
  id: string,
  content: string,
  assets: readonly string[],
  bytesOf: (asset: string) => Uint8Array,
  updatedAt = Date.now(),
  options: CanvasSaveOptions = {},
): Promise<'saved' | 'conflict'> {
  const wanted = new Set(assets);
  let conflict = false;
  const saved = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    let result: StoredDocument | undefined;
    const request: IDBRequest<StoredDocument | undefined> = store.get(id);
    request.addEventListener('success', () => {
      const file = request.result;
      remember(id, file);
      if (!file?.book) return;
      if (options.base !== undefined && file.content !== options.base) {
        conflict = true;
        return;
      }
      Object.assign(file, { content, updatedAt });
      store.put(file);
      result = file;
      const keys: IDBRequest<IDBValidKey[]> = store.getAllKeys(canvasAssetRange(id));
      keys.addEventListener('success', () => {
        const have = new Set(
          keys.result.map((k) => String(k).slice((id + '/canvas-asset/').length)),
        );
        for (const asset of options.removed ?? [])
          if (have.has(asset) && !wanted.has(asset)) store.delete(canvasAssetId(id, asset));
        for (const asset of wanted)
          if (!have.has(asset)) store.put(canvasAssetRecord(id, asset, bytesOf(asset)));
        savedCanvasAssets.set(id, wanted);
      });
    });
    return () => result;
  });
  if (conflict) return 'conflict';
  const file = found(saved);
  remember(id, file);
  announce(id, file.updatedAt, { content: true });
  return 'saved';
}

function canvasAssetRecord(tab: string, asset: string, bytes: Uint8Array): CanvasAssetRecord {
  return {
    id: canvasAssetId(tab, asset),
    kind: 'canvas-asset',
    tab,
    asset,
    bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  };
}

/**
 * A canvas tab's save while the page is hidden or closed, without a read first (as
 * `checkpointSave`): the record as last known, and the asset records not saved yet.
 */
export function checkpointCanvas(
  id: string,
  content: string,
  assets: readonly string[],
  bytesOf: (asset: string) => Uint8Array,
  updatedAt: number,
): Promise<void> | undefined {
  const file = known.get(id);
  if (!connected || !file) return undefined;
  const tx = connected.transaction(FILES, 'readwrite', { durability: 'strict' });
  const store = tx.objectStore(FILES);
  const record: StoredDocument = { ...file, content, updatedAt };
  store.put(record);
  const saved = savedCanvasAssets.get(id) ?? new Set<string>();
  for (const asset of assets)
    if (!saved.has(asset)) store.put(canvasAssetRecord(id, asset, bytesOf(asset)));
  tx.commit();
  remember(id, record);
  announce(id, record.updatedAt, {
    content: true,
    closing: {
      bookName: record.bookName,
      tab: record.tab,
      group: record.group ?? null,
      color: record.color ?? null,
      name: record.name,
      importNote: !!record.importNote,
    },
  });
  return new Promise((resolve, reject) => {
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('abort', () => reject(tx.error ?? new Error('File transaction aborted')));
  });
}

/** Copies a canvas tab's asset records to another tab (Duplicate). */
async function copyCanvasAssets(from: string, to: string): Promise<void> {
  await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const req: IDBRequest<CanvasAssetRecord[]> = store.getAll(canvasAssetRange(from));
    req.addEventListener('success', () => {
      for (const record of req.result)
        store.put({ ...record, id: canvasAssetId(to, record.asset), tab: to });
    });
    return () => undefined;
  });
}

export function addSheet(
  book: string,
  pasted?: string,
  before?: string,
  move?: { chart: Chart; name: string },
) {
  return editWorkbook(book, (docs, put, _remove, snapshot, grid) => {
    let n = 1;
    while (hasName(docs, 'Sheet' + n)) n++;
    let name = move?.name ?? 'Sheet' + n;
    if (move && hasName(docs, name))
      throw new Error('That name is already taken. Try a different one.');
    const wb = grid();
    const sheet = snapshot ? crypto.randomUUID() : found(wb.sheets()[0]).id;
    if (pasted && snapshot) {
      wb.apply({ type: 'pasteSheet', id: sheet, snapshot: pasted });
      const pastedName = found(wb.sheets().find((s) => s.id === sheet)).name;
      if (!hasName(docs, pastedName)) name = pastedName;
      else wb.apply({ type: 'renameSheet', sheet, name });
    } else if (snapshot) wb.apply({ type: 'addSheet', id: sheet, name });
    else if (wb.sheets()[0]?.name !== name) wb.apply({ type: 'renameSheet', sheet, name });
    if (move) {
      wb.apply([
        { type: 'removeChart', chart: move.chart.id },
        { type: 'addChart', sheet, ...withoutZ(move.chart) },
      ]);
    }
    const first = found(docs[0]);
    const tab = {
      ...newRecord(book, first.bookName, name, ''),
      kind: 'sheet' as const,
      sheet,
      createdAt: first.createdAt,
      tab: docs.length,
    };
    put(tab);
    const at = before === undefined ? -1 : docs.findIndex((doc) => doc.id === before);
    if (at >= 0) {
      docs.splice(at, 0, tab);
      reorder(docs, put);
    }
    return tab;
  });
}

export function showSheets(book: string, ids: string[]) {
  return editWorkbook(book, (docs, put, _remove, _snapshot, grid) => {
    const toShow = docs.filter((tab) => tab.sheet && tab.hidden && ids.includes(tab.id));
    grid().apply(
      toShow.flatMap((tab) =>
        tab.sheet ? [{ type: 'showSheet' as const, sheet: tab.sheet }] : [],
      ),
    );
    for (const tab of toShow) put({ ...tab, hidden: false });
  });
}

export function setSheetAppearance(
  book: string,
  op: Extract<SheetOp, { type: 'setSheetColor' | 'hideSheet' | 'showSheet' }>,
) {
  return editWorkbook(book, (docs, put, _remove, _snapshot, grid) => {
    const tab = found(docs.find((d) => d.sheet === op.sheet));
    const wb = grid();
    wb.apply(op);
    const sheet = found(wb.sheets().find((s) => s.id === op.sheet));
    put({ ...tab, color: sheet.color, hidden: sheet.hidden });
  });
}
export function renameDocument(book: string, id: string, name: string) {
  return editWorkbook(book, (docs, put, _remove, _snapshot, grid) => {
    const tab = found(docs.find((d) => d.id === id));
    if (!name.trim()) {
      if (tab.sheet) throw new Error('Sheet name cannot be blank.');
      return;
    }
    if (
      hasName(
        docs.filter((d) => d.id !== id),
        name,
      )
    )
      throw new Error(
        tab.sheet
          ? 'That name is already taken. Try a different one.'
          : 'There is already a document named ' + name + '.',
      );
    if (tab.sheet) {
      if (/[[\]:*?/\\]/.test(name)) {
        throw new Error(
          'A sheet name cannot contain any of the following characters: [ ] : * ? / \\',
        );
      }
      if (name.startsWith("'") || name.endsWith("'")) {
        throw new Error('A sheet name cannot begin or end with an apostrophe.');
      }
      grid().apply({ type: 'renameSheet', sheet: tab.sheet, name });
    }
    put(tab, { name });
  });
}
/**
 * Number the tabs in this order, keeping each group's documents together where its first one is
 * (DOCS-BOOK-008).
 */
function reorder(docs: StoredDocument[], put: (doc: StoredDocument, fields: Metadata) => void) {
  const order: StoredDocument[] = [];
  for (const doc of docs) {
    if (order.includes(doc)) continue;
    const id = doc.group?.id;
    if (id) order.push(...docs.filter((d) => d.group?.id === id));
    else order.push(doc);
  }
  order.forEach((doc, tab) => {
    if (doc.tab !== tab) put(doc, { tab });
  });
}
function groupsOf(docs: FileRecord[]) {
  const groups = new Map<string, DocGroup>();
  for (const doc of docs) if (doc.group) groups.set(doc.group.id, doc.group);
  return [...groups.values()];
}
function checkGroupName(docs: FileRecord[], name: string, except?: string) {
  if (!name.trim()) throw new Error('A group needs a name.');
  if (
    groupsOf(docs).some(
      (g) => g.id !== except && g.name.toLowerCase() === name.trim().toLowerCase(),
    )
  )
    throw new Error('There is already a group named ' + name.trim() + '.');
}
/** The name a new group gets: "Group N", with the smallest N not used. */
export function newGroupName(docs: FileRecord[]) {
  const used = new Set(groupsOf(docs).map((g) => g.name.toLowerCase()));
  for (let n = 1; ; n++) if (!used.has('group ' + n)) return 'Group ' + n;
}
/** Make a group of these documents, which leave their old groups, where the first of them is. */
export function createGroup(book: string, name: string, ids: string[]) {
  return editWorkbook(book, (docs, put) => {
    checkGroupName(docs, name);
    const members = docs.filter((d) => ids.includes(d.id));
    if (!members.length) throw new Error('Choose the documents to put in the group.');
    const group = { id: crypto.randomUUID(), name: name.trim() };
    for (const doc of members) put(doc, { group });
    const first = docs.indexOf(found(members[0]));
    const rest = docs.filter((d) => !members.includes(d));
    rest.splice(Math.min(first, rest.length), 0, ...members);
    // Take the members out of their old groups' runs before the old groups are put together.
    reorder(rest, put);
    return group;
  });
}
/** A document tab's colour, as a sheet tab's (null: No Color). */
export function setDocumentColor(book: string, id: string, color: string | null | undefined) {
  return editWorkbook(book, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    if ((doc.color ?? null) !== (color ?? null)) put(doc, { color: color ?? null });
  });
}
/** Put a document at the end of a group, or, with null, right after the group it is in. */
export function moveToGroup(book: string, id: string, group: string | null) {
  return editWorkbook(book, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    const target = group ? groupsOf(docs).find((g) => g.id === group) : null;
    if (group && !target) throw new Error('There is no such group.');
    const anchorGroup = target?.id ?? doc.group?.id;
    if (!anchorGroup || (target && doc.group?.id === target.id)) return;
    const last = docs.findLastIndex((d) => d !== doc && d.group?.id === anchorGroup);
    put(doc, { group: target ?? null });
    const rest = docs.filter((d) => d !== doc);
    const at = last < 0 ? rest.length : rest.indexOf(found(docs[last])) + 1;
    rest.splice(at, 0, doc);
    reorder(rest, put);
  });
}
export function renameGroup(book: string, group: string, name: string) {
  return editWorkbook(book, (docs, put) => {
    checkGroupName(docs, name, group);
    for (const doc of docs)
      if (doc.group?.id === group) put(doc, { group: { id: group, name: name.trim() } });
  });
}
export function ungroup(book: string, group: string) {
  return editWorkbook(book, (docs, put) => {
    for (const doc of docs) if (doc.group?.id === group) put(doc, { group: null });
  });
}
/** Move a whole group so that it starts where the document `before` is. */
export function moveGroup(book: string, group: string, before: string) {
  return editWorkbook(book, (docs, put) => {
    const members = docs.filter((d) => d.group?.id === group);
    if (members.some((d) => d.id === before)) return;
    const rest = docs.filter((d) => d.group?.id !== group);
    const at = rest.findIndex((d) => d.id === before);
    const from = docs.indexOf(found(members[0]));
    // Dropped on a tab to its right, the group goes after that tab, as a dragged tab does.
    const target = at < 0 ? rest.length : docs.indexOf(found(rest[at])) > from ? at + 1 : at;
    rest.splice(target, 0, ...members);
    reorder(rest, put);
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
export function reorderSheet(book: string, id: string, before?: string) {
  return editWorkbook(book, (docs, put) => {
    if (id === before) return;
    const from = docs.findIndex((doc) => doc.id === id);
    if (from < 0) return;
    const doc = found(docs.splice(from, 1)[0]);
    const at = before === undefined ? -1 : docs.findIndex((d) => d.id === before);
    docs.splice(at < 0 ? docs.length : at, 0, doc);
    reorder(docs, put);
  });
}

export async function duplicateDocument(book: string, id: string) {
  const copy = await duplicateTab(book, id);
  if (canvasKind(copy.kind)) await copyCanvasAssets(id, copy.id);
  return copy;
}
function duplicateTab(book: string, id: string) {
  return editWorkbook(book, (docs, put, _remove, _snapshot, grid) => {
    const original = found(docs.find((d) => d.id === id));
    const copy = {
      ...original,
      ...newRecord(book, original.bookName, availableName(docs, original.name), original.content),
      createdAt: original.createdAt,
      tab: -1,
    };
    if (original.sheet) {
      const wb = grid();
      copy.sheet = crypto.randomUUID();
      wb.apply({ type: 'duplicateSheet', sheet: original.sheet, id: copy.sheet });
      const base = found(wb.sheets().find((s) => s.id === copy.sheet)).name;
      let name = base;
      for (let n = 2; hasName(docs, name); n++) {
        const suffix = ' ' + n;
        name = [...base].slice(0, 31 - suffix.length).join('') + suffix;
      }
      if (name !== base) wb.apply({ type: 'renameSheet', sheet: copy.sheet, name });
      copy.name = name;
      copy.hidden = false;
    }
    docs.splice(docs.indexOf(original) + 1, 0, copy);
    reorder(docs, put);
    return copy;
  });
}
export async function removeDocument(book: string, id: string) {
  const removed = await editWorkbook(book, (docs, put, remove, _snapshot, grid) => {
    if (docs.length === 1) throw new Error('A workbook needs at least one document.');
    const doc = found(docs.find((d) => d.id === id));
    if (doc.sheet && docs.some((d) => d.id !== id && d.sheet))
      grid().apply({ type: 'removeSheet', sheet: doc.sheet });
    remove(doc);
    const remaining = docs.filter((d) => d.id !== id);
    reorder(remaining, put);
    // Deleting the final tab changes the workbook even when no surviving tab moved.
    if (doc === docs.at(-1)) put(found(remaining[0]));
  });
  await prunePictures(book);
  return removed;
}

/**
 * Deletes the picture records of a workbook that none of its records names any more
 * (CHANGE-ASSET-002): not its tabs, the grids, their versions or their edits not yet merged.
 * Other pages forget which pictures they think are stored, so a picture they still hold (in an
 * undo, say) is written again with their next save.
 */
async function prunePictures(book: string) {
  const sheets = sheetsId(book);
  const gone = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const deleted: string[] = [];
    readStoreRecords(
      store,
      (key) => isDocumentKey(key) || key === sheets || key.startsWith(sheets + '/'),
      (records) => {
        const mine = records.filter((r) => r.book === book || r.id.startsWith(sheets));
        const named = new Set(namedAssets(mine.map((r) => JSON.stringify(r)).join('\n')));
        const keys = store.getAllKeys(pictureAssetRange(book));
        keys.addEventListener('success', () => {
          for (const key of keys.result) {
            const asset = String(key).slice(pictureAssetId(book, '').length);
            if (named.has(asset)) continue;
            store.delete(key);
            deleted.push(asset);
          }
        });
      },
    );
    return () => deleted;
  });
  if (!gone.length) return;
  for (const asset of gone) storedPictures.get(book)?.delete(asset);
  announce(pictureAssetId(book, ''), Date.now(), { book, pictures: 'pruned' });
}
export async function copyWorkbook(book: string, active: string) {
  const canvases: [string, string][] = [];
  const copied = await editWorkbook(book, (docs, put, _remove, snapshot) => {
    const newBook = crypto.randomUUID();
    const ids = new Map(docs.map((doc) => [doc.id, crypto.randomUUID()]));
    for (const doc of docs)
      if (canvasKind(doc.kind)) canvases.push([doc.id, found(ids.get(doc.id))]);
    if (snapshot)
      put({
        ...snapshot,
        id: sheetsId(newBook),
        book: newBook,
        bookName: 'Copy of ' + snapshot.bookName,
        createdAt: Date.now(),
        content: relinked(snapshot.content, book, newBook, ids),
      });
    for (const doc of docs) {
      put({
        ...doc,
        id: found(ids.get(doc.id)),
        book: newBook,
        bookName: 'Copy of ' + doc.bookName,
        createdAt: Date.now(),
        content: doc.sheet ? '' : relinked(doc.content, book, newBook, ids),
      });
    }
    return { book: newBook, id: found(ids.get(active)) };
  });
  // A canvas's asset bytes are records of their own (CANVAS-IO-001): the copy gets its own.
  for (const [from, to] of canvases) await copyCanvasAssets(from, to);
  await copyPictureAssets(book, copied.book);
  return copied;
}
/** The copy of a workbook gets its own records of the pictures it names. */
async function copyPictureAssets(from: string, to: string): Promise<void> {
  await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const request = store.getAll(pictureAssetRange(from));
    request.addEventListener('success', () => {
      for (const record of request.result as PictureAssetRecord[])
        store.put({ ...record, id: pictureAssetId(to, record.asset) });
    });
    return () => undefined;
  });
}
export async function saveDocument(
  id: string,
  content: string,
  history: HistoryEntry[],
  updatedAt: number,
) {
  const saved = found(
    await changeFile(id, (file, tx) => {
      Object.assign(file, { content, history, updatedAt });
      tx.objectStore(FILES).put(file);
      keepPictures(tx.objectStore(FILES), file.book, content);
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

/** Chromium's IndexedDB refuses a record over 133,169,152 bytes, serialized. A grid record
 * holds the workbook and its kept versions: they stay under this, with room for the rest. */
const RECORD_BUDGET = 120 * 1024 * 1024;

/** Local sheet versions share the grid record and its transaction. Keep the newest even
 * when it alone exceeds the closed editor's 20 MiB history budget, as long as the record that
 * also holds `current` (the workbook it is saved with) can still be stored. */
function keepSheetVersion(file: StoredDocument, content: string, at: number, current: string) {
  if (file.versions?.[0]?.content === content) return false;
  const versions: SheetVersion[] = [{ id: crypto.randomUUID(), at, content }];
  const reserved = new Blob([current]).size;
  let bytes = new Blob([content]).size;
  if (reserved + bytes > RECORD_BUDGET) return false;
  for (const previous of file.versions ?? []) {
    bytes += new Blob([previous.content]).size;
    if (versions.length >= 50 || bytes > 20 * 1024 * 1024 || reserved + bytes > RECORD_BUDGET)
      break;
    versions.push(previous);
  }
  file.versions = versions;
  return true;
}
export async function saveSheetVersion(id: string) {
  const result = found(
    await changeFile(id, (file, tx) => {
      const kept = keepSheetVersion(file, file.content, Date.now(), file.content);
      if (kept) tx.objectStore(FILES).put(file);
      return { kept, versions: file.versions ?? [] };
    }),
  );
  return result;
}

export type SheetEdit = {
  id: string;
  ops: SheetOp[];
  history: HistoryEntry[];
  structure: boolean;
  positions: TabPosition[] | undefined;
  snapshot?: { before: string; after: string };
};

/** The snapshot was produced by an authorized edit in the writer. Load it only over the
 * exact state the writer edited. Rebase onto a changed workbook using current permissions. */
export function replaySheetEdit(model: Workbook, { ops, snapshot }: SheetEdit) {
  if (snapshot && model.toJson() === snapshot.before) {
    model.reloadSnapshot(snapshot.after);
    return () => model.reloadSnapshot(snapshot.before);
  }
  const { reverse } = model.apply(ops);
  return () => model.apply(reverse);
}

let lastEditOrder = 0;

export function sheetEditId(id: string) {
  // Sort commits across tabs and keep operations from one tab in the order entered.
  lastEditOrder = Math.max(
    lastEditOrder + 1,
    Math.round((performance.timeOrigin + performance.now()) * 1000),
  );
  return `${id}/edits/${String(lastEditOrder).padStart(17, '0')}/${crypto.randomUUID()}`;
}

function sheetEditRange(id: string, folder = 'edits') {
  const prefix = `${id}/${folder}/`;
  return IDBKeyRange.bound(prefix, prefix + '\uffff');
}

const rejectedSheetEditId = (id: string, editId: string) =>
  id + '/rejected' + editId.slice((id + '/edits').length);

const sheetBackupKey = (id: string) => 'usual-office-sheet-edits/1/' + id;

function sheetBackupIds(id: string): string[] {
  try {
    const prefix = sheetBackupKey(id) + '/edits/';
    const storage = globalThis.window?.localStorage;
    if (!storage) return [];
    return Object.keys(storage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => key.slice(sheetBackupKey('').length));
  } catch {
    return [];
  }
}

function clearSheetBackup(editId: string) {
  try {
    globalThis.window?.localStorage.removeItem(sheetBackupKey(editId));
  } catch {
    // The IndexedDB journal does not depend on this storage being available.
  }
}

const recoveredSheetEditId = (id: string, editId: string) =>
  id + '/recovered' + editId.slice((id + '/edits').length);

/** Start a durable write at edit time. Its single request can commit without any JS callbacks,
 * even if the page closes before the scheduled snapshot save. Queue entries have no workbook
 * metadata, so they never appear in file lists or as workbook tabs. */
export function stageSheetEdit(edit: SheetEdit): Promise<void> {
  // A renderer can close before IndexedDB even receives the transaction. Keep a synchronous
  // copy until IndexedDB acknowledges it. Larger edits can still use IndexedDB on its own.
  try {
    globalThis.window?.localStorage.setItem(sheetBackupKey(edit.id), JSON.stringify(edit));
  } catch {
    // The localStorage quota is smaller than IndexedDB's.
  }
  return run(
    'readwrite',
    (tx) => {
      tx.objectStore(FILES).put(edit);
      // The bytes of a picture it brings: the edit names it.
      keepPictures(
        tx.objectStore(FILES),
        edit.id.slice(0, edit.id.indexOf('/sheets/')),
        JSON.stringify(edit.ops),
        edit.snapshot?.after,
      );
      tx.commit();
      return () => undefined;
    },
    [FILES],
    { durability: 'strict' },
  ).finally(() => clearSheetBackup(edit.id));
}

type SheetSnapshot = { base: string; content: string; ids: Set<string>; keepVersion: boolean };

function syncGridTabs(
  model: Workbook,
  file: StoredDocument,
  docs: StoredDocument[],
  positionsToRestore: TabPosition[] | undefined,
  store: IDBObjectStore,
) {
  const sheets = model.sheets();
  const bySheet = new Map(docs.filter((d) => d.sheet).map((d) => [d.sheet, d]));
  const ordered = sheets.map((sheet) => {
    const previous = bySheet.get(sheet.id);
    bySheet.delete(sheet.id);
    const tab = previous ?? {
      ...newRecord(file.book, file.bookName, sheet.name, ''),
      kind: 'sheet' as const,
      sheet: sheet.id,
      createdAt: file.createdAt,
      tab: -1,
    };
    const position = positionsToRestore?.find((t) => t.sheet === sheet.id);
    if (position) Object.assign(tab, { id: position.id, group: position.group ?? null });
    Object.assign(tab, { name: sheet.name, hidden: sheet.hidden, color: sheet.color });
    store.put(tab);
    return tab;
  });
  for (const removed of bySheet.values()) store.delete(removed.id);
  // Keep document slots, insert worksheets in engine order, then keep groups together.
  let slot = 0;
  const tabs = docs.flatMap((d) => (d.sheet ? ordered.slice(slot, ++slot) : [d]));
  tabs.push(...ordered.slice(slot));
  if (positionsToRestore) {
    const places = new Map(positionsToRestore.map((t) => [t.id, t]));
    tabs.sort((a, b) => (places.get(a.id)?.tab ?? a.tab) - (places.get(b.id)?.tab ?? b.tab));
    for (const tab of tabs) {
      const place = places.get(tab.id);
      if (place && !sameGroup(tab.group, place.group)) {
        tab.group = place.group ?? null;
        store.put(tab);
      }
    }
  }
  reorder(tabs, (tab, fields) => {
    Object.assign(tab, fields);
    store.put(tab);
  });
  const ids = tabs.toSorted((a, b) => a.tab - b.tab).flatMap((t) => t.sheet ?? []);
  ids.forEach((sheet, to) => {
    if (model.sheets()[to]?.id !== sheet) model.apply({ type: 'moveSheet', sheet, to });
  });
}

/** Fold committed edits into the latest snapshot and remove their queue entries atomically. */
export async function saveSheetEdits(id: string, local?: SheetSnapshot) {
  let failure: unknown;
  const result = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const queued: IDBRequest<SheetEdit[]> = store.getAll(sheetEditRange(id));
    const oldRejections = store.getAllKeys(sheetEditRange(id, 'rejected'));
    const oldRecoveries = store.getAllKeys(sheetEditRange(id, 'recovered'));
    const req: IDBRequest<StoredDocument | undefined> = store.get(id);
    let saved: StoredDocument | undefined;
    let wroteSnapshot = false;
    let structure = false;
    let rejected = false;
    let backups = new Set<string>();

    function abort(error: unknown) {
      failure = error;
      tx.abort();
    }

    function save(file: StoredDocument, edits: SheetEdit[], docs: StoredDocument[]) {
      try {
        let content: string;
        if (
          local?.base === file.content &&
          edits.length === local.ids.size &&
          edits.every((edit) => local.ids.has(edit.id)) &&
          !edits.some((edit) => edit.structure)
        ) {
          content = local.content;
        } else {
          using model = Workbook.fromJson(file.content);
          const documents = docs.filter((doc) => !doc.sheet);
          edits = edits.filter((edit) => {
            try {
              const reverse = replaySheetEdit(model, edit);
              if (
                edit.structure &&
                model.sheets().some((sheet) => hasName(documents, sheet.name))
              ) {
                reverse();
                throw new Error('This tab name is already in use.');
              }
              return true;
            } catch {
              // An edit can be invalid after a change in another tab (for example, deleting
              // its sheet). Tell its writer without blocking the other edits or future reads.
              store.delete(edit.id);
              if (local?.ids.has(edit.id)) rejected = true;
              if (!local?.ids.has(edit.id) || backups.has(edit.id))
                store.put({ id: rejectedSheetEditId(id, edit.id) });
              return false;
            }
          });
          if (!edits.length) return;
          structure = edits.some((edit) => edit.structure);
          if (structure)
            syncGridTabs(
              model,
              file,
              docs,
              edits.findLast((edit) => edit.positions)?.positions,
              store,
            );
          content = model.toJson();
        }
        const at = Date.now();
        const keepVersion =
          local?.keepVersion ??
          (at - (file.versions?.[0]?.at ?? -Infinity) >= 300_000 ||
            edits.some((edit) => edit.ops.some((op) => op.type === 'replaceWorkbook')));
        if (keepVersion) keepSheetVersion(file, file.content, file.updatedAt, content);
        const history = [
          ...edits.toReversed().flatMap((edit) => edit.history),
          ...(file.history ?? []),
        ].slice(0, 100);
        saved = { ...file, content, history, updatedAt: at };
        store.put(saved);
        keepPictures(store, file.book, content);
        for (const edit of edits) {
          store.delete(edit.id);
          // A second reader might see the backup before this transaction can clear it. A
          // late IndexedDB write of the same edit must also be ignored.
          if (backups.has(edit.id)) store.put({ id: recoveredSheetEditId(id, edit.id) });
        }
        wroteSnapshot = true;
      } catch (error) {
        abort(error);
      }
    }

    req.onsuccess = () => {
      const file = req.result;
      backups = new Set(sheetBackupIds(id));
      if (file?.kind !== 'sheets') {
        store.delete(sheetEditRange(id));
        return;
      }
      saved = file;
      const completed = new Set(oldRecoveries.result);
      const refused = new Set(oldRejections.result);
      rejected = [...(local?.ids ?? [])].some((key) => refused.has(rejectedSheetEditId(id, key)));
      const byId = new Map(queued.result.map((edit) => [edit.id, edit]));
      for (const editId of backups) {
        if (byId.has(editId)) continue;
        try {
          const data = globalThis.window?.localStorage.getItem(sheetBackupKey(editId));
          const edit = data ? (JSON.parse(data) as SheetEdit | null) : null;
          if (edit?.id === editId && Array.isArray(edit.ops) && Array.isArray(edit.history))
            byId.set(editId, edit);
        } catch {
          // The IndexedDB entry remains the source of truth if the backup is unreadable.
        }
      }
      const edits = [...byId.values()]
        .filter((edit) => {
          if (
            !completed.has(recoveredSheetEditId(id, edit.id)) &&
            !refused.has(rejectedSheetEditId(id, edit.id))
          )
            return true;
          store.delete(edit.id);
          return false;
        })
        .toSorted((a, b) => a.id.localeCompare(b.id));
      if (!edits.length) return;
      if (edits.some((edit) => edit.structure)) {
        const members: IDBRequest<StoredDocument[]> = store.getAll();
        members.onsuccess = () =>
          save(
            file,
            edits,
            workbookDocuments(members.result, file.book).filter((d) => d.kind !== 'sheets'),
          );
      } else save(file, edits, []);
    };
    return () => ({ record: saved, changed: wroteSnapshot, structure, rejected, backups });
  }).catch((error) => {
    throw failure ?? error;
  });
  const { record } = result;
  result.backups.forEach(clearSheetBackup);
  remember(id, record);
  if (record && result.changed)
    announce(id, record.updatedAt, result.structure ? { book: record.book } : undefined);
  return result;
}

/** A chart as `addChart` takes it: its place in the stack is the workbook's to give. */
function withoutZ<T extends { z?: number }>(object: T): Omit<T, 'z'> {
  const { z: _z, ...rest } = object;
  return rest;
}
