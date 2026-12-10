import { addAsset, assetBytes, loadIo, namedAssets } from '@usual-office/core';
import { Canvas } from '@usual-office/core/canvas';
import { Deck } from '@usual-office/core/slides';
import { base64 } from './image.ts';
import type { CanvasAsset, Content } from '@usual-office/core/backend';
import type { Part, Tab } from '@usual-office/core/book';
import { bookKey, FILES, logRange, run } from './store/db.ts';
import { latestGrids, latestTab, newBookRecord, resyncRecords } from './store/local.ts';
import { noteAdded } from './store/addedTab.ts';
import { bookOpsBetween, withWorkbook } from './store/workbook.ts';
export { isUpgradeBlocked, subscribeToUpgrade } from './store/db.ts';
import {
  Access,
  Workbook,
  type Chart,
  type Op as SheetOp,
  type SummaryItem,
} from '@usual-office/core/sheets';
/** A named group of a workbook's documents (DOCS-BOOK-008). */
export type DocGroup = { id: string; name: string };
export type FileRecord = {
  kind?: 'doc' | 'sheet' | 'sheets' | 'canvas' | 'html' | 'slides';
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
  /** A canvas, HTML or slides tab's assets, and where their bytes are in the asset store
   * (CHANGE-ASSET-003); a canvas saved before names its bytes by `canvas-asset` records. */
  assets?: CanvasAsset[];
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
export type SheetVersion = {
  id: string;
  at: number;
  content: string;
  /** A slides tab's version: the assets its content names (SLIDES-TAB-002). */
  assets?: CanvasAsset[];
};
export type StoredDocument = FileRecord & { history?: HistoryEntry[]; versions?: SheetVersion[] };
export function lastOpened(file: FileRecord): number {
  return file.lastOpenedAt ?? file.updatedAt;
}

export function isDocumentKey(key: string): boolean {
  return (
    !key.includes('/log/') &&
    !key.endsWith('/book') &&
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
export function readStoreRecords(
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

/** Reads only the tab records belonging to `book`, avoiding scanning unrelated workbooks. */
export function listBookFiles(book: string, tabIds: readonly string[]): Promise<FileRecord[]> {
  return run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    if (!tabIds.length) return () => [];
    const ordered: (FileRecord | undefined)[] = Array.from({ length: tabIds.length });
    tabIds.forEach((tabId, i) => {
      const req: IDBRequest<StoredDocument | undefined> = store.get(tabId);
      req.onsuccess = () => {
        const file = req.result;
        if (file && file.book === book && file.kind !== 'sheets') ordered[i] = file;
      };
    });
    return () =>
      ordered.filter((f): f is FileRecord => f !== undefined).toSorted((a, b) => a.tab - b.tab);
  });
}

type Metadata = Partial<Pick<FileRecord, 'name' | 'bookName' | 'tab' | 'group' | 'color'>>;
export type SaveNotice = Metadata & {
  remote?: boolean;
  book?: string;
  file: string;
  updatedAt: number;
  /** Set when the file was deleted. */
  deleted?: true;
  /** Set when a canvas tab's content was written (not only its name, place or colour). */
  content?: true;
  /** Set by a closing page of an earlier version, whose write could not read the record
   * first: what it wrote. */
  closing?: Metadata & { name: string; importNote: boolean };
  /** Set when picture records of `book` were deleted: what this page knows of them is stale. */
  pictures?: 'pruned';
};
const listeners = new Set<(notice: SaveNotice) => void>();
let channel: BroadcastChannel | undefined;

function saves() {
  if (!channel) {
    channel = new BroadcastChannel('usual-office-document-saves');
    channel.addEventListener('message', ({ data }: MessageEvent<SaveNotice>) => {
      if (data.pictures && data.book) storedPictures.delete(data.book);
      // A closing page wrote a record as it last knew it: only the book says what its tabs
      // are (CHANGE-LOG-013), so the workbook's records are written again from it.
      if (data.closing) void resyncFile(data.file).catch(() => undefined);
      for (const f of listeners) f({ ...data, remote: true });
    });
  }
  return channel;
}
/** Writes the tab records of the workbook a record is in again, as its book has them. */
async function resyncFile(id: string) {
  const record = await run('readonly', (tx) => {
    const req: IDBRequest<StoredDocument | undefined> = tx.objectStore(FILES).get(id);
    return () => req.result;
  });
  if (record?.book) await resyncRecords(record.book);
}
export function watchSaves(f: (notice: SaveNotice) => void) {
  saves();
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
export function announce(
  file: string,
  updatedAt: number,
  extra?: Omit<SaveNotice, 'file' | 'updatedAt'>,
) {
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
      });
      return () => result;
    },
    stores,
  );
}

/**
 * A record by ID, its content as the workbook's log has it: the content at the revision
 * folded, with the changes after it applied (CHANGE-LOG-006, CHANGE-LOG-013).
 */
export async function readFile(id: string): Promise<StoredDocument | undefined> {
  const file = await readStoredFile(id);
  if (!file) return undefined;
  return file.kind === 'sheets' ? latestGrids(file) : file.sheet ? file : latestTab(file);
}
/** A record as it is stored; for the grids, with an earlier version's queued edits folded in. */
export async function readStoredFile(id: string): Promise<StoredDocument | undefined> {
  const sheets = id.endsWith('/sheets');
  const backedUp = sheets && sheetBackupIds(id).length > 0;
  const { file, queued } = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const req: IDBRequest<StoredDocument | undefined> = store.get(id);
    const count = sheets ? store.count(sheetEditRange(id)) : undefined;
    return () => ({ file: req.result?.book ? req.result : undefined, queued: count?.result ?? 0 });
  });
  // Its pictures' bytes, for the engine that opens it (CHANGE-ASSET-001).
  if (file && !assetTabKind(file.kind)) await loadPictureAssets(file.book, file.content);
  // A writer may have closed after committing its queue entry but before folding it in.
  if (file?.kind === 'sheets' && (queued || backedUp || sheetBackupIds(id).length))
    return (await saveSheetEdits(id)).record;
  return file;
}
/** Marks a tab opened now (Home's recent workbooks) and answers its record as stored. */
export async function openFile(book: string, id: string) {
  return changeFile(id, (file, tx) => {
    if (file.book !== book || file.kind === 'sheets' || file.hidden) return undefined;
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
    if (!file.hidden && file.kind !== 'sheets' && !recent.has(file.book))
      recent.set(file.book, file);
  }
  return [...recent.values()];
}

export function newRecord(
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
  kind: 'document' | 'sheet' | 'canvas' | 'html' | 'slides';
  id: string;
  name: string;
  group?: DocGroup;
  color?: string;
  hidden?: boolean;
  content?: string;
  sheet?: string;
  /** A canvas tab's native file, with its assets' bytes (CANVAS-IO-011). */
  canvas?: string;
  /** A slides tab's native file, with its assets' bytes (SLIDES-TAB-002). */
  slides?: string;
};

/**
 * Whether a tab is kept by the canvas engine: a canvas, or an HTML tab's page canvas
 * (spec/html), whose assets are `canvas-asset` records too.
 */
export function canvasKind(kind: string | undefined): kind is 'canvas' | 'html' {
  return kind === 'canvas' || kind === 'html';
}

/** Whether a tab is kept by the slides engine (SLIDES-TAB-001). */
export function slidesKind(kind: string | undefined): kind is 'slides' {
  return kind === 'slides';
}

/** Whether a tab's record names its assets' bytes in the asset store (`assets`): a canvas, an
 * HTML tab or a slides tab (CHANGE-ASSET-003, SLIDES-TAB-002). */
export function assetTabKind(kind: string | undefined): kind is 'canvas' | 'html' | 'slides' {
  return canvasKind(kind) || slidesKind(kind);
}

/** A tab's kind as the book names it. */
export function bookKind(record: Pick<FileRecord, 'kind' | 'sheet'>): Tab['kind'] {
  return record.sheet ? 'sheet' : assetTabKind(record.kind) ? record.kind : 'document';
}

/** A slides tab's native file with its assets' bytes, from its record and the asset store. */
async function slidesFileOf(tab: FileRecord): Promise<string> {
  using deck = Deck.fromJson(tab.content, await readCanvasAssets(tab));
  return deck.toJson();
}

/** A slides tab's record content (no asset bytes) and its assets, from its native file: the page
 * keeps their bytes, which the record's workbook keeps when it is stored (CHANGE-ASSET-003). */
export function slidesRecordsOf(deck: Deck) {
  return {
    content: deck.toJson({ assetData: false }),
    assets: deck.assets().flatMap(({ id }) => {
      const bytes = deck.assetBytes(id);
      return bytes ? [{ id, asset: addAsset(bytes) }] : [];
    }),
  };
}

/** A canvas tab's native file with its assets' bytes, from its record and the asset store. */
async function canvasFileOf(tab: FileRecord): Promise<string> {
  using canvas = Canvas.fromJson(tab.content, await readCanvasAssets(tab));
  return canvas.toJson();
}

/**
 * A canvas tab's record content (no asset bytes) and its assets, from its native file: the
 * page keeps their bytes, which the record's workbook keeps when it is stored (CHANGE-ASSET-003).
 */
function canvasRecordsOf(json: string) {
  using canvas = Canvas.fromJson(json);
  return {
    content: canvas.toJson({ assetData: false }),
    assets: canvas.assets().map((a) => ({ id: a.id, asset: addAsset(canvas.assetBytes(a.id)) })),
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
  // Each tab's content as the log has it (CHANGE-LOG-013).
  const tabs = await Promise.all(
    workbookDocuments(await listFiles(), book).map(async (t) =>
      t.sheet ? t : ((await readFile(t.id)) ?? t),
    ),
  );
  const first = found(tabs[0]);
  const grids = tabs.some((t) => t.sheet) ? await readFile(sheetsId(book)) : undefined;
  const named = [
    ...tabs.flatMap((t) => (assetTabKind(t.kind) || t.sheet ? [] : [t.content])),
    grids?.content ?? '',
  ];
  await loadPictureAssets(book, named.join('\n'));
  const assets = pictureBytes(named);
  return {
    format: 'usual-office-workbook',
    version: 1,
    id: book,
    name: first.bookName,
    tabs: await Promise.all(
      tabs.map(async (t): Promise<WorkbookFileTab> => ({
        kind: bookKind(t),
        id: t.id,
        name: t.name,
        ...(t.group && { group: t.group }),
        ...(t.color && { color: t.color }),
        ...(t.hidden && { hidden: true }),
        ...(canvasKind(t.kind)
          ? { canvas: await canvasFileOf(t) }
          : slidesKind(t.kind)
            ? { slides: await slidesFileOf(t) }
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
  const records: StoredDocument[] = file.tabs.map((t, i) => {
    const id = found(ids.get(t.id));
    let content = t.sheet ? '' : relinked(t.content ?? '', from, book, ids);
    let assets: CanvasAsset[] | undefined;
    if (canvasKind(t.kind)) {
      ({ content, assets } = canvasRecordsOf(relinked(t.canvas ?? '', from, book, ids)));
    } else if (slidesKind(t.kind)) {
      using deck = Deck.fromJson(t.slides ?? '');
      ({ content, assets } = slidesRecordsOf(deck));
    }
    return {
      ...newRecord(book, file.name, t.name, content),
      id,
      tab: i,
      ...(t.group && { group: t.group }),
      ...(t.color && { color: t.color }),
      ...(t.hidden && !assetTabKind(t.kind) && { hidden: true }),
      ...(t.kind === 'sheet' && { kind: 'sheet' as const, sheet: t.sheet }),
      ...(assetTabKind(t.kind) && { kind: t.kind }),
      ...(assets && { assets }),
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
  return storeNewWorkbook(active, records);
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
    await loadIo();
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

async function storeNewWorkbook(active: StoredDocument, records: StoredDocument[]) {
  await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    for (const record of records) store.add(record);
    // The new workbook's book, at revision 0 (CHANGE-LOG-001).
    store.put(newBookRecord(active.book, records));
    // The bytes of its pictures and canvas assets the page has (CHANGE-ASSET-001, -003).
    keepPictures(
      store,
      active.book,
      ...records.map((r) => (r.assets ? JSON.stringify(r.assets) : r.content)),
    );
    return () => undefined;
  });
  announce(active.id, active.updatedAt, { book: active.book });
  return active;
}

/** The records of a workbook's tabs, without the grids'. */
function workbookRecords(book: string): Promise<StoredDocument[]> {
  return run('readonly', (tx) => {
    let records: StoredDocument[] = [];
    readStoreRecords(tx.objectStore(FILES), isDocumentKey, (all) => {
      records = all.filter((r) => r.book === book && r.kind !== 'sheets');
    });
    return () => records;
  });
}

/** A tab as the book has it, with its record's content and dates. */
function tabRecord(
  book: string,
  bookName: string,
  t: Tab,
  at: number,
  record: StoredDocument | undefined,
): StoredDocument {
  const kind =
    t.kind === 'sheet' ? ('sheet' as const) : t.kind === 'document' ? record?.kind : t.kind;
  const doc: StoredDocument = {
    ...(record ?? newRecord(book, bookName, t.name, '')),
    id: t.id,
    book,
    bookName,
    name: t.name,
    tab: at,
    group: t.group ?? null,
    color: t.color ?? null,
    hidden: !!t.hidden,
  };
  if (kind) doc.kind = kind;
  else delete doc.kind;
  if (t.sheet) doc.sheet = t.sheet;
  return doc;
}

/** A record as a book tab (CHANGE-BOOK-001). */
function tabOf(doc: StoredDocument): Tab {
  return {
    id: doc.id,
    kind: bookKind(doc),
    name: doc.name,
    ...(doc.sheet && { sheet: doc.sheet }),
    ...(doc.group && { group: { id: doc.group.id, name: doc.group.name } }),
    ...(doc.color && { color: doc.color }),
    ...(doc.hidden && doc.sheet && { hidden: true }),
  };
}

/** Applies the grids' reverses of a tab structure function's trial, as accepted. */
function takeBack(grids: Workbook, reverse: SheetOp[], last: string | undefined) {
  if (reverse.length) {
    const own = grids.swapAccess(Access.accepted());
    try {
      grids.apply(reverse);
    } finally {
      grids.swapAccess(own).free();
    }
  }
  grids.setLastChange(last);
}

type GridHandle = Pick<Workbook, 'sheets' | 'apply' | 'toJson' | 'structureProtected'>;

/**
 * Changes the workbook's tabs as one change of its log (CHANGE-LOG-008): `edit` is given the
 * tabs as records, in order, and changes them with `put` and `remove`, and the grids with
 * `grid`; what it did becomes the change's book part and, for the grids, its sheets part
 * (CHANGE-BOOK-004). Tabs it adds bring their first content. Answers once the change is
 * committed. `snapshot` says whether the workbook has grids yet.
 */
async function editWorkbook<T>(
  book: string,
  edit: (
    docs: StoredDocument[],
    put: (doc: StoredDocument, fields?: Metadata) => void,
    remove: (doc: StoredDocument) => void,
    snapshot: boolean,
    grid: () => GridHandle,
  ) => T,
): Promise<T> {
  return withWorkbook(book, async (wb) => {
    if (wb.book.value.tabs.some((t) => t.kind === 'sheet') && !wb.grids) await wb.loadGrids();
    const records = await workbookRecords(book);
    // Read after the waits: the book is as this page has it now.
    const value = wb.book.value;
    const byId = new Map(records.map((r) => [r.id, r]));
    const docs = value.tabs.map((t, i) => tabRecord(book, value.name, t, i, byId.get(t.id)));
    const current = new Map(docs.map((d) => [d.id, d]));
    const removed = new Set<string>();
    const put = (doc: StoredDocument, fields: Metadata = {}) => {
      Object.assign(doc, fields);
      current.set(doc.id, doc);
      removed.delete(doc.id);
    };
    const remove = (doc: StoredDocument) => {
      removed.add(doc.id);
    };
    const live = wb.grids;
    let scratch: Workbook | undefined;
    const ops: SheetOp[] = [];
    const reverse: SheetOp[] = [];
    const last = live?.lastChange();
    const handle = (wbk: Workbook): GridHandle => ({
      sheets: () => wbk.sheets(),
      toJson: () => wbk.toJson(),
      structureProtected: () => wbk.structureProtected(),
      apply: (input: SheetOp | SheetOp[]) => {
        const list = Array.isArray(input) ? input : [input];
        const applied = wbk.apply(list);
        ops.push(...list);
        reverse.unshift(...applied.reverse);
        return applied;
      },
    });
    const grid = () => handle(live ?? (scratch ??= Workbook.create()));
    try {
      let result: T;
      let final: StoredDocument[];
      // Tried on the grids as they are, then taken back: the change applies it again.
      try {
        result = edit(docs, put, remove, !!live, grid);
        final = [...current.values()]
          .filter((d) => !removed.has(d.id) && d.book === book)
          .toSorted((a, b) => a.tab - b.tab);
        const order = final.flatMap((d) => d.sheet ?? []);
        const before = value.tabs.filter((t) => t.kind === 'sheet');
        const moved = before.some((t) => {
          const at = final.findIndex((d) => d.id === t.id);
          return at >= 0 && (at !== value.tabs.indexOf(t) || final[at]?.group?.id !== t.group?.id);
        });
        if (live && (moved || order.length !== before.length) && live.structureProtected())
          throw new Error('The workbook structure is protected.');
        const grids = live ?? scratch;
        if (grids && order.length)
          order.forEach((id, to) => {
            if (grids.sheets()[to]?.id !== id) grid().apply({ type: 'moveSheet', sheet: id, to });
          });
      } finally {
        if (live) takeBack(live, reverse, last);
      }
      const tabs = final.map(tabOf);
      const bookOps = bookOpsBetween(value.tabs, tabs);
      const parts: Part[] = [];
      if (bookOps.length) parts.push({ kind: 'book', ops: bookOps });
      if (live && ops.length) parts.push({ kind: 'sheets', ops });
      if (!parts.length) return result;
      const added = final.filter((d) => !value.tabs.some((t) => t.id === d.id));
      const created: Content[] = added.flatMap((d) =>
        d.sheet ? [] : [{ of: d.id, json: d.content, ...(d.assets && { assets: d.assets }) }],
      );
      if (!live && scratch && tabs.some((t) => t.kind === 'sheet'))
        created.push({ of: 'sheets', json: scratch.toJson() });
      const note = created.length ? { created } : undefined;
      const lastSheet = !!live && !tabs.some((t) => t.kind === 'sheet');
      const change = lastSheet ? wb.withoutGrids(() => wb.edit(parts, note)) : wb.edit(parts, note);
      const sheetMoved = tabs.some((t) => {
        const was = value.tabs.findIndex((x) => x.id === t.id);
        return (
          t.kind === 'sheet' &&
          was >= 0 &&
          (was !== tabs.indexOf(t) || value.tabs[was]?.group?.id !== t.group?.id)
        );
      });
      if (live && !lastSheet && (ops.length || sheetMoved)) wb.tabsChanged(change);
      await wb.flush();
      // What a record keeps beside its content: a tab added with an import's note.
      for (const d of added)
        if (d.importNote) await setImportNote(d.id, d.importNote).catch(() => undefined);
      return result;
    } finally {
      scratch?.free();
    }
  });
}
export function renameWorkbook(book: string, bookName: string) {
  return withWorkbook(book, async (wb) => {
    if (wb.book.value.name === bookName) return;
    wb.edit([{ kind: 'book', ops: [{ type: 'renameBook', name: bookName }] }]);
    await wb.flush();
  });
}
/** Deletes a workbook: its tabs' records, its grids, pictures and log (CHANGE-BACKEND-001). */
export async function deleteWorkbook(book: string) {
  const gone = await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const sheets = sheetsId(book);
    const deleted: StoredDocument[] = [];
    readStoreRecords(store, isDocumentKey, (records) => {
      for (const doc of workbookDocuments(records, book)) {
        store.delete(doc.id);
        if (canvasKind(doc.kind)) store.delete(canvasAssetRange(doc.id));
        deleted.push(doc);
      }
    });
    store.delete(sheets);
    store.delete(sheetEditRange(sheets));
    store.delete(sheetEditRange(sheets, 'rejected'));
    store.delete(sheetEditRange(sheets, 'recovered'));
    store.delete(pictureAssetRange(book));
    store.delete(logRange(book));
    // Kept so that a closing page's write of one of its records is deleted again.
    store.put({ id: bookKey(book), kind: 'book-model', deleted: true });
    return () => deleted;
  });
  storedPictures.delete(book);
  sheetBackupIds(sheetsId(book)).forEach(clearSheetBackup);
  const now = Date.now();
  for (const doc of gone) {
    announce(doc.id, now, { book, deleted: true });
  }
}
async function setImportNote(id: string, note: string) {
  await changeFile(id, (file, tx) => {
    file.importNote = note;
    tx.objectStore(FILES).put(file);
  });
}
export function hasName(docs: FileRecord[], name: string) {
  return docs.some((doc) => doc.name.toLowerCase() === name.toLowerCase());
}
function availableName(docs: FileRecord[], name?: string) {
  if (name && !hasName(docs, name)) return name;
  for (let n = name ? 2 : 1; ; n++) {
    const candidate = name ? name + ' (' + n + ')' : 'Document ' + n;
    if (!hasName(docs, candidate)) return candidate;
  }
}
/** A tab added by a New command, which one undo in it takes away (SLIDES-TAB-003). */
async function noted<T extends { id: string; sheet?: string | undefined }>(
  book: string,
  adding: Promise<T>,
): Promise<T> {
  const tab = await adding;
  noteAdded(book, tab.id, tab.sheet);
  return tab;
}
export function addDocument(book: string, content: string, name?: string, note?: string) {
  return noted(
    book,
    editWorkbook(book, (docs, put) => {
      const file = newRecord(
        book,
        found(docs[0]).bookName,
        availableName(docs, name),
        content,
        note,
      );
      // createdAt is the workbook creation time, including after its first document is removed.
      file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
      put(file, { tab: docs.length });
      return file;
    }),
  );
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
export const pictureAssetId = (book: string, asset: string) => book + '/picture-asset/' + asset;
/** Every picture record of a workbook: ids `<book>/picture-asset/…`. */
export function pictureAssetRange(book: string) {
  return IDBKeyRange.bound(book + '/picture-asset/', book + '/picture-asset/\uffff');
}
/** The pictures each workbook has records of, as this page last read or wrote them. */
const storedPictures = new Map<string, Set<string>>();
const loadingPictures = new Map<string, Promise<void>>();

// Assets a device has no bytes of yet (a workbook opened from its upstream): fetched when content
// naming them is opened, a few at a time, and once the workbook is open, the rest in the
// background (CHANGE-ASSET-001). The session following an upstream says where they come from.

/** Where a workbook's asset bytes come from when its store lacks them. */
export type AssetSource = (asset: string) => Promise<Uint8Array | undefined>;
const assetSources = new Map<string, AssetSource>();
/** How many assets are fetched at once. */
const FETCH_AT_ONCE = 6;
type Fetch = { key: string; start: () => void };
/** Fetches waiting for a slot, the next first; and those running or waiting, by record ID. */
const waiting: Fetch[] = [];
const fetches = new Map<string, Promise<void>>();
let fetching = 0;

/** Sets (or, with `undefined`, clears) where a workbook's missing asset bytes are fetched from;
 * the answer clears it again if it is still this one. */
export function setAssetSource(book: string, source: AssetSource | undefined): () => void {
  if (source) assetSources.set(book, source);
  else assetSources.delete(book);
  return () => {
    if (source && assetSources.get(book) === source) assetSources.delete(book);
  };
}

function nextFetch() {
  while (fetching < FETCH_AT_ONCE && waiting.length) {
    fetching++;
    waiting.shift()?.start();
  }
}

/** Puts an asset's bytes in the workbook's asset store. */
export async function storeAsset(book: string, asset: string, bytes: Uint8Array): Promise<void> {
  await run('readwrite', (tx) => {
    tx.objectStore(FILES).put({
      id: pictureAssetId(book, asset),
      kind: 'picture-asset',
      asset,
      bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
    } satisfies PictureAssetRecord);
    tx.addEventListener('complete', () => markPictureStored(book, asset));
    return () => undefined;
  });
}

/**
 * Fetches the bytes of those `assets` the workbook's store lacks from where its session follows,
 * and stores them: six at a time, each once however often it is asked for. Asked with `first`,
 * they go before those waiting (content being opened before the background's). Without a
 * source, or when one cannot be fetched, the store is left without it.
 */
export async function fetchMissingAssets(
  book: string,
  assets: readonly string[],
  { first = false }: { first?: boolean } = {},
): Promise<void> {
  const source = assetSources.get(book);
  if (!source || !assets.length) return;
  const wanted = [...new Set(assets)].filter(
    (asset) => !pictureStored(book, asset) && assetBytes(asset) === undefined,
  );
  if (!wanted.length) return;
  const have = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const keys = wanted.map((asset) => store.getKey(pictureAssetId(book, asset)));
    return () => new Set(wanted.filter((_, i) => keys[i]?.result !== undefined));
  });
  for (const asset of have) markPictureStored(book, asset);
  const jobs: Promise<void>[] = [];
  for (const asset of wanted) {
    if (have.has(asset)) continue;
    const key = pictureAssetId(book, asset);
    const running = fetches.get(key);
    if (running) {
      // Waiting still: asked for first, it goes to the front.
      const at = first ? waiting.findIndex((w) => w.key === key) : -1;
      if (at > 0) waiting.unshift(...waiting.splice(at, 1));
      jobs.push(running);
      continue;
    }
    const job = new Promise<void>((resolve) => {
      const fetch: Fetch = {
        key,
        start: () => {
          void source(asset)
            .then((bytes) => (bytes ? storeAsset(book, asset, bytes) : undefined))
            .catch(() => undefined)
            .finally(() => {
              fetching--;
              fetches.delete(key);
              resolve();
              nextFetch();
            });
        },
      };
      if (first) waiting.unshift(fetch);
      else waiting.push(fetch);
    });
    fetches.set(key, job);
    jobs.push(job);
  }
  nextFetch();
  await Promise.all(jobs);
}

/** An asset's bytes: the page's, or the workbook's store's, fetched first when it lacks them. */
export async function readAsset(book: string, asset: string): Promise<Uint8Array | undefined> {
  const known = assetBytes(asset);
  if (known) return known;
  await fetchMissingAssets(book, [asset], { first: true });
  const record = await run('readonly', (tx) => {
    const req: IDBRequest<PictureAssetRecord | undefined> = tx
      .objectStore(FILES)
      .get(pictureAssetId(book, asset));
    return () => req.result;
  });
  return record && new Uint8Array(await record.bytes.arrayBuffer());
}

/** Whether this page knows the workbook's asset store has the bytes of an asset. */
export function pictureStored(book: string, asset: string): boolean {
  return storedPictures.get(book)?.has(asset) ?? false;
}
/** The workbook's asset store has the bytes of an asset now. */
export function markPictureStored(book: string, asset: string): void {
  const stored = storedPictures.get(book) ?? new Set<string>();
  storedPictures.set(book, stored);
  stored.add(asset);
}

/**
 * Gives the page the bytes of a workbook's pictures before content naming them is opened or a
 * change naming them applied: those `ids` names that it does not have yet (all of them when no
 * `ids` is given), as another tab of the browser may have added some since.
 */
export async function loadPictureAssetIds(book: string, ids?: readonly string[]): Promise<void> {
  const missing = () =>
    ids === undefined ? undefined : new Set(ids.filter((asset) => assetBytes(asset) === undefined));
  if (missing()?.size === 0) return;
  // Those the store lacks too come from the workbook's upstream first.
  if (ids) await fetchMissingAssets(book, [...(missing() ?? [])], { first: true });
  await loadingPictures.get(book)?.catch(() => undefined);
  const wanted = missing();
  if (wanted?.size === 0) return;
  const loading = run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const records: PictureAssetRecord[] = [];
    const keys = store.getAllKeys(pictureAssetRange(book));
    keys.addEventListener('success', () => {
      for (const key of keys.result) {
        const asset = String(key).slice(pictureAssetId(book, '').length);
        if (wanted ? !wanted.has(asset) : assetBytes(asset) !== undefined) continue;
        const request: IDBRequest<PictureAssetRecord> = store.get(key);
        request.addEventListener('success', () => records.push(request.result));
      }
    });
    return () => ({ records, keys: keys.result.map(String) });
  })
    .then(async ({ records, keys }) => {
      for (const key of keys) markPictureStored(book, key.slice(pictureAssetId(book, '').length));
      for (const record of records) addAsset(new Uint8Array(await record.bytes.arrayBuffer()));
    })
    .finally(() => {
      if (loadingPictures.get(book) === loading) loadingPictures.delete(book);
    });
  loadingPictures.set(book, loading);
  return loading;
}

export async function loadPictureAssets(book: string, json?: string): Promise<void> {
  return loadPictureAssetIds(book, json === undefined ? undefined : namedAssets(json));
}

/**
 * Writes, in the caller's transaction, the bytes of the pictures `ids` names that the
 * workbook has no record of: content is saved naming its pictures, so their bytes are written
 * once, when first saved, and never again with it.
 */
export function keepPictureAssetIds(store: IDBObjectStore, book: string, ids: readonly string[]) {
  if (!ids.length) return;
  const stored = storedPictures.get(book) ?? new Set<string>();
  storedPictures.set(book, stored);
  const written: string[] = [];
  for (const asset of ids) {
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

export function keepPictures(store: IDBObjectStore, book: string, ...json: (string | undefined)[]) {
  const ids = new Set<string>();
  for (const s of json) {
    if (!s) continue;
    for (const id of namedAssets(s)) ids.add(id);
  }
  if (ids.size) keepPictureAssetIds(store, book, [...ids]);
}

// Canvas tabs (CANVAS-IO-001): the tab record holds the native file without asset bytes, and
// names each asset's bytes in the workbook's asset store (`assets`, CHANGE-ASSET-003), where
// pictures' are. A tab saved before keeps them as hidden records `{ id, kind: 'canvas-asset',
// tab, asset, bytes }` with no `book`, read until the tab's content is next folded.

/** A canvas asset's bytes, stored beside its tab by an earlier version. */
export type CanvasAssetRecord = {
  id: string;
  kind: 'canvas-asset';
  tab: string;
  asset: string;
  bytes: Blob;
};
const canvasAssetId = (tab: string, asset: string) => tab + '/canvas-asset/' + asset;
/** Every asset record of a canvas tab: ids `<tab>/canvas-asset/…`. */
export function canvasAssetRange(tab: string) {
  return IDBKeyRange.bound(tab + '/canvas-asset/', tab + '/canvas-asset/\uffff');
}

/** "Canvas N" with the smallest N ≥ 1 that no tab of the workbook has, ignoring case. */
export function nextCanvasName(docs: FileRecord[]): string {
  for (let n = 1; ; n++) if (!hasName(docs, 'Canvas ' + n)) return 'Canvas ' + n;
}

/** Adds a canvas tab after the last tab (CANVAS-IO-001). */
export function addCanvas(book: string, content: string) {
  return noted(
    book,
    editWorkbook(book, (docs, put) => {
      const file: StoredDocument = {
        ...newRecord(book, found(docs[0]).bookName, nextCanvasName(docs), content),
        kind: 'canvas',
      };
      file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
      put(file, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
      return file;
    }),
  );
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
 * named `name` (made unique) for Open as HTML Tab (HTML-TAB-002). Its asset bytes are put in the
 * workbook's asset store first (CHANGE-ASSET-003).
 */
export async function addHtmlTab(
  book: string,
  content: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  place?: { after: string; name: string },
) {
  const stored = assets.size
    ? await withWorkbook(book, (wb) =>
        Promise.all(
          [...assets].map(async ([id, bytes]) => ({
            id,
            asset: await wb.session.assets.put(bytes),
          })),
        ),
      )
    : undefined;
  return noted(
    book,
    editWorkbook(book, (docs, put) => {
      const name = place ? freeName(docs, place.name) : nextHtmlName(docs);
      const made: StoredDocument = {
        ...newRecord(book, found(docs[0]).bookName, name, content),
        kind: 'html',
        ...(stored && { assets: stored }),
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
    }),
  );
}

/** "Slides N" with the smallest N ≥ 1 that no tab of the workbook has, ignoring case. */
export function nextSlidesName(docs: FileRecord[]): string {
  for (let n = 1; ; n++) if (!hasName(docs, 'Slides ' + n)) return 'Slides ' + n;
}

/**
 * Adds a slides tab after the last tab (SLIDES-TAB-003), named "Slides N", or `name` (made
 * unique) for an opened PowerPoint file (SLIDES-TAB-005). Its asset bytes are put in the
 * workbook's asset store first (CHANGE-ASSET-003).
 */
export async function addSlides(
  book: string,
  content: string,
  assets: ReadonlyMap<string, Uint8Array> = new Map(),
  name?: string,
  note?: string,
) {
  const stored = assets.size
    ? await withWorkbook(book, (wb) =>
        Promise.all(
          [...assets].map(async ([id, bytes]) => ({
            id,
            asset: await wb.session.assets.put(bytes),
          })),
        ),
      )
    : undefined;
  return noted(
    book,
    editWorkbook(book, (docs, put) => {
      const file: StoredDocument = {
        ...newRecord(
          book,
          found(docs[0]).bookName,
          name ? freeName(docs, name) : nextSlidesName(docs),
          content,
          note,
        ),
        kind: 'slides',
        ...(stored && { assets: stored }),
      };
      file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
      put(file, { tab: Math.max(...docs.map((d) => d.tab)) + 1 });
      return file;
    }),
  );
}

/** A new workbook of one slides tab, both named `name` (SLIDES-TAB-005). */
export function createSlidesWorkbook(deck: Deck, name: string, note?: string) {
  const { content, assets } = slidesRecordsOf(deck);
  const file: StoredDocument = {
    ...newRecord(crypto.randomUUID(), name, name, content, note),
    kind: 'slides',
    assets,
  };
  return storeNewWorkbook(file, [file]);
}

/**
 * A canvas tab's asset bytes by asset id (only the ids `only` gives, when it does): from the
 * asset store, where its record names them (`assets`), and from the records an earlier version
 * kept for the tab. Given a record, read as it is (with changes from the log after its fold
 * applied, see `readFile`); given an id, the stored record's. Bytes the store lacks are fetched
 * from the workbook's upstream first (`fetchMissingAssets`), but for the ids in `later`, which
 * are read only when stored already.
 */
export async function readCanvasAssets(
  tab: string | Pick<FileRecord, 'id' | 'book' | 'assets'>,
  only?: readonly string[],
  { later }: { later?: ReadonlySet<string> | undefined } = {},
): Promise<Map<string, Uint8Array>> {
  if (only && only.length === 0) return new Map();
  const record = typeof tab === 'string' ? await readStoredFile(tab) : tab;
  if (!record) return new Map();
  const wanted = only && new Set(only);
  const out = new Map<string, Uint8Array>();
  const mapped = new Set<string>();
  const stored: CanvasAsset[] = [];
  for (const entry of record.assets ?? []) {
    mapped.add(entry.id);
    if (wanted && !wanted.has(entry.id)) continue;
    // The page has the bytes of an asset it added or applied a change naming.
    const bytes = assetBytes(entry.asset);
    if (bytes) out.set(entry.id, bytes);
    else stored.push(entry);
  }
  // Those the store lacks are fetched first, but for the ones that may come `later`.
  await fetchMissingAssets(
    record.book,
    stored.filter((entry) => !later?.has(entry.id)).map((entry) => entry.asset),
    { first: true },
  );
  const read = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const assets = stored.map(
      ({ asset }) =>
        store.get(pictureAssetId(record.book, asset)) as IDBRequest<PictureAssetRecord | undefined>,
    );
    const legacy: IDBRequest<CanvasAssetRecord[]> = store.getAll(canvasAssetRange(record.id));
    return () => ({ assets: assets.map((r) => r.result), legacy: legacy.result });
  });
  for (const [i, entry] of stored.entries()) {
    const kept = read.assets[i];
    if (kept) out.set(entry.id, new Uint8Array(await kept.bytes.arrayBuffer()));
  }
  for (const old of read.legacy)
    if (!mapped.has(old.asset) && (!wanted || wanted.has(old.asset)))
      out.set(old.asset, new Uint8Array(await old.bytes.arrayBuffer()));
  return out;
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
  const adding = editWorkbook(book, (docs, put, _remove, snapshot, grid) => {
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
  return pasted || move ? adding : noted(book, adding);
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
  // The content as the log has it, its changes not yet folded applied (CHANGE-LOG-013).
  const latest = await readFile(id);
  const copy = await duplicateTab(book, id, latest?.sheet ? undefined : latest);
  // Assets an earlier version kept beside the tab: the copy gets its own.
  if (canvasKind(copy.kind)) await copyCanvasAssets(id, copy.id);
  return copy;
}
function duplicateTab(book: string, id: string, latest: StoredDocument | undefined) {
  return editWorkbook(book, (docs, put, _remove, _snapshot, grid) => {
    const original = found(docs.find((d) => d.id === id));
    const content = latest?.content ?? original.content;
    const copy = {
      ...original,
      ...newRecord(book, original.bookName, availableName(docs, original.name), content),
      ...(latest?.assets && { assets: latest.assets }),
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
 * (CHANGE-ASSET-002): not its tabs, the grids, their versions, the changes of its log or an
 * earlier version's edits not yet merged.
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
      (key) =>
        isDocumentKey(key) ||
        key === sheets ||
        key.startsWith(sheets + '/') ||
        key.startsWith(book + '/log/'),
      (records) => {
        const mine = records.filter(
          (r) => r.book === book || r.id.startsWith(sheets) || r.id.startsWith(book + '/log/'),
        );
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
  // The book and the grids as this page has them, every change committed.
  const { value, grids } = await withWorkbook(book, async (wb) => {
    await wb.flush();
    if (wb.book.value.tabs.some((t) => t.kind === 'sheet') && !wb.grids) await wb.loadGrids();
    return { value: wb.book.value, grids: wb.grids?.toJson() };
  });
  // Each tab's content as the log has it (CHANGE-LOG-013).
  const stored = await workbookRecords(book);
  const latest = await Promise.all(stored.map(async (r) => (r.sheet ? r : await latestTab(r))));
  const records = new Map(latest.map((r) => [r.id, r]));
  const snapshot = grids === undefined ? undefined : await readStoredFile(sheetsId(book));
  const newBook = crypto.randomUUID();
  const ids = new Map(value.tabs.map((t) => [t.id, crypto.randomUUID()]));
  const bookName = 'Copy of ' + value.name;
  const now = Date.now();
  const copies: StoredDocument[] = value.tabs.map((t, i) => {
    const doc = tabRecord(book, value.name, t, i, records.get(t.id));
    return {
      ...doc,
      id: found(ids.get(t.id)),
      book: newBook,
      bookName,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
      content: doc.sheet ? '' : relinked(doc.content, book, newBook, ids),
    };
  });
  if (grids !== undefined)
    copies.push({
      ...(snapshot ?? newRecord(newBook, bookName, '', '')),
      id: sheetsId(newBook),
      book: newBook,
      bookName,
      name: '',
      tab: -1,
      kind: 'sheets',
      createdAt: now,
      updatedAt: now,
      content: relinked(grids, book, newBook, ids),
    });
  const id = found(ids.get(active));
  await storeNewWorkbook(found(copies.find((c) => c.id === id)), copies);
  // Asset records an earlier version kept beside a canvas tab: the copy gets its own.
  for (const t of value.tabs)
    if (t.kind === 'canvas' || t.kind === 'html')
      await copyCanvasAssets(t.id, found(ids.get(t.id)));
  await copyPictureAssets(book, newBook);
  return { book: newBook, id };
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
export function dismissImportNote(id: string) {
  return changeFile(id, (file, tx) => {
    delete file.importNote;
    tx.objectStore(FILES).put(file);
  });
}
/** Chromium's IndexedDB refuses a record over 133,169,152 bytes, serialized. A grid record
 * holds the workbook and its kept versions: they stay under this, with room for the rest. */
const RECORD_BUDGET = 120 * 1024 * 1024;

/** Local sheet versions share the grid record and its transaction. Keep the newest even
 * when it alone exceeds the closed editor's 20 MiB history budget, as long as the record that
 * also holds `current` (the workbook it is saved with) can still be stored. */
export function keepSheetVersion(
  file: StoredDocument,
  content: string,
  at: number,
  current: string,
  assets?: CanvasAsset[],
) {
  if (file.versions?.[0]?.content === content) return false;
  const versions: SheetVersion[] = [
    { id: crypto.randomUUID(), at, content, ...(assets?.length && { assets }) },
  ];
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

/** Where an earlier version's queued grid edit put the tabs. */
type TabPosition = Pick<FileRecord, 'id' | 'sheet' | 'tab' | 'group'>;
const sameGroup = (a: DocGroup | null | undefined, b: DocGroup | null | undefined) =>
  (a?.id ?? null) === (b?.id ?? null) && (a?.name ?? null) === (b?.name ?? null);

/** An edit an earlier version queued for the grids, folded in once (CHANGE-LOG-009). */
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

export function sheetEditRange(id: string, folder = 'edits') {
  const prefix = `${id}/${folder}/`;
  return IDBKeyRange.bound(prefix, prefix + '\uffff');
}

const rejectedSheetEditId = (id: string, editId: string) =>
  id + '/rejected' + editId.slice((id + '/edits').length);

const sheetBackupKey = (id: string) => 'usual-office-sheet-edits/1/' + id;

export function sheetBackupIds(id: string): string[] {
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
  if (record && result.changed)
    announce(id, record.updatedAt, result.structure ? { book: record.book } : undefined);
  return result;
}

/** A chart as `addChart` takes it: its place in the stack is the workbook's to give. */
function withoutZ<T extends { z?: number }>(object: T): Omit<T, 'z'> {
  const { z: _z, ...rest } = object;
  return rest;
}
