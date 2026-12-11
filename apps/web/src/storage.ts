import { addAsset, assetBytes, loadIo, namedAssets } from '@usual-office/core';
import type { CanvasAsset, Content } from '@usual-office/core/backend';
import { loadBook, type Part, type Tab } from '@usual-office/core/book';
import { Canvas, loadCanvas } from '@usual-office/core/canvas';
import {
  Access,
  loadSheets,
  Sheets,
  type Chart,
  type Op as SheetOp,
  type SummaryItem,
} from '@usual-office/core/sheets';
import { Deck, loadSlides } from '@usual-office/core/slides';

import { base64 } from './image.ts';
import { noteAdded } from './store/addedTab.ts';
import {
  ALL_STORES,
  ASSETS,
  bookKey,
  BY_BOOK,
  CHECKPOINTS,
  CHUNKS,
  deleteByIndex,
  LOGS,
  logRange,
  run,
  TABS,
  VERSIONS,
  WORKBOOKS,
} from './store/db.ts';
import {
  engineForKind,
  isBook,
  latestGrids,
  latestTab,
  newBookRecord,
  saveVersionInTx,
  type BookRecord,
  type CheckpointRecord,
  type ChunkRecord,
  type DeletedBook,
  type LogRecord,
  type VersionRecord,
} from './store/local.ts';
import { bookOpsBetween, withWorkbook } from './store/workbook.ts';

export { isUpgradeBlocked, subscribeToUpgrade } from './store/db.ts';

/** A named group of a workbook's documents (DOCS-BOOK-008). */
export type DocGroup = { id: string; name: string };

/** Lightweight tab metadata stored in IndexedDB v2 `tabs` store (no content/versions/history). */
export type TabRecord = {
  id: string;
  book: string;
  bookName: string;
  name: string;
  tab: number;
  kind?: 'doc' | 'sheet' | 'canvas' | 'html' | 'slides';
  sheet?: string;
  color?: string | null;
  hidden?: boolean;
  group?: DocGroup | null;
  importNote?: string;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};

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
  /** A canvas, HTML or slides tab's assets, and where their bytes are in the asset store. */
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

/** Strips heavy content/versions/history/assets before writing lightweight metadata to `tabs`. */
export function toTabRecord(file: FileRecord): TabRecord {
  const row: TabRecord = {
    id: file.id,
    book: file.book,
    bookName: file.bookName,
    name: file.name,
    tab: file.tab,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    lastOpenedAt: file.lastOpenedAt,
  };
  if (file.kind && file.kind !== 'sheets') row.kind = file.kind;
  if (file.sheet) row.sheet = file.sheet;
  if (file.color !== undefined) row.color = file.color;
  if (file.hidden) row.hidden = true;
  if (file.group !== undefined) row.group = file.group;
  if (file.importNote) row.importNote = file.importNote;
  return row;
}

/** Converts a lightweight `TabRecord` from `tabs` into a `FileRecord` (content is empty string). */
export function tabToFileRecord(row: TabRecord): FileRecord {
  return { ...row, content: '' };
}

/** Reads lightweight tab metadata for every workbook (zero content/versions/chunks touched). */
export function listFiles(): Promise<FileRecord[]> {
  return run(
    'readonly',
    (tx) => {
      const req: IDBRequest<TabRecord[]> = tx.objectStore(TABS).getAll();
      return () => req.result.filter((row) => typeof row.book === 'string').map(tabToFileRecord);
    },
    [TABS],
  );
}

/** Reads only the lightweight tab records belonging to `book` using the `by_book` index. */
export function listBookFiles(book: string, _tabIds?: readonly string[]): Promise<FileRecord[]> {
  return run(
    'readonly',
    (tx) => {
      const req: IDBRequest<TabRecord[]> = tx
        .objectStore(TABS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      return () => req.result.map(tabToFileRecord).toSorted((a, b) => a.tab - b.tab);
    },
    [TABS],
  );
}

/** Total stored checkpoint + chunk byte size for a workbook (for File › Info). */
export function workbookByteSize(book: string): Promise<{ bytes: number; updatedAt: number }> {
  return run(
    'readonly',
    (tx) => {
      const cpsReq: IDBRequest<CheckpointRecord[]> = tx
        .objectStore(CHECKPOINTS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      return () => {
        let bytes = 0;
        let updatedAt = 0;
        for (const cp of cpsReq.result) {
          updatedAt = Math.max(updatedAt, cp.updatedAt);
          if (cp.manifest) bytes += cp.manifest.byteLength;
          else if (cp.json) bytes += new Blob([cp.json]).size;
        }
        for (const chunk of chunksReq.result) {
          bytes += chunk.data.byteLength;
        }
        return { bytes, updatedAt };
      };
    },
    [CHECKPOINTS, CHUNKS],
  );
}

type Metadata = Partial<Pick<FileRecord, 'name' | 'bookName' | 'tab' | 'group' | 'color'>>;
export type SaveNotice = Metadata & {
  remote?: boolean;
  book?: string;
  file: string;
  updatedAt: number;
  /** Set when the file was deleted. */
  deleted?: true;
  /** Set when a tab's content was folded (not its tab list/metadata). */
  content?: true;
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

/**
 * A record by ID, its content as the workbook's log has it: its checkpoint at the revision
 * folded, with the changes after it applied (CHANGE-LOG-006, CHANGE-LOG-013).
 */
export async function readFile(id: string): Promise<StoredDocument | undefined> {
  if (id.endsWith('/sheets')) {
    return latestGrids(id.slice(0, -'/sheets'.length));
  }
  const tab = await run(
    'readonly',
    (tx) => {
      const req: IDBRequest<TabRecord | undefined> = tx.objectStore(TABS).get(id);
      return () => req.result;
    },
    [TABS],
  );
  if (!tab) return undefined;
  const record = tabToFileRecord(tab);
  return record.sheet ? record : latestTab(record);
}

/** Marks a tab opened now (Home's recent workbooks) using a tiny metadata-only write. */
export async function openFile(book: string, id: string): Promise<StoredDocument | undefined> {
  const now = Date.now();
  return run(
    'readwrite',
    (tx) => {
      let result: StoredDocument | undefined;
      const tabs = tx.objectStore(TABS);
      const workbooks = tx.objectStore(WORKBOOKS);
      const req: IDBRequest<TabRecord | undefined> = tabs.get(id);
      req.onsuccess = () => {
        const tab = req.result;
        if (!tab || tab.book !== book || tab.hidden) return;
        tab.lastOpenedAt = now;
        tabs.put(tab);
        result = tabToFileRecord(tab);
        const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(book),
        );
        bookReq.onsuccess = () => {
          if (isBook(bookReq.result)) {
            bookReq.result.lastOpenedAt = now;
            workbooks.put(bookReq.result);
          }
        };
      };
      return () => result;
    },
    [TABS, WORKBOOKS],
  );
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

export function createSheetWorkbook(content: string, name: string, grids: Sheets) {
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
  /** The bytes of every picture its documents and sheets name, as base64 by asset ID. */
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

/** Whether a tab is kept by the canvas engine: a canvas or an HTML tab's page canvas. */
export function canvasKind(kind: string | undefined): kind is 'canvas' | 'html' {
  return kind === 'canvas' || kind === 'html';
}

/** Whether a tab is kept by the slides engine (SLIDES-TAB-001). */
export function slidesKind(kind: string | undefined): kind is 'slides' {
  return kind === 'slides';
}

/** Whether a tab's record names its assets' bytes in the asset store. */
export function assetTabKind(kind: string | undefined): kind is 'canvas' | 'html' | 'slides' {
  return canvasKind(kind) || slidesKind(kind);
}

/** A tab's kind as the book names it. */
export function bookKind(
  record: Pick<FileRecord, 'kind' | 'sheet'>,
): 'document' | 'sheet' | 'canvas' | 'html' | 'slides' {
  return record.sheet ? 'sheet' : assetTabKind(record.kind) ? record.kind : 'document';
}

/** A slides tab's native file with its assets' bytes, from its record and the asset store. */
async function slidesFileOf(tab: FileRecord): Promise<string> {
  const [, assets] = await Promise.all([loadSlides(), readCanvasAssets(tab)]);
  using deck = Deck.fromJson(tab.content, assets);
  return deck.toJson();
}

/** A slides tab's record content (no asset bytes) and its assets, from its native file. */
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
  const [, assets] = await Promise.all([loadCanvas(), readCanvasAssets(tab)]);
  using canvas = Canvas.fromJson(tab.content, assets);
  return canvas.toJson();
}

/** A canvas tab's record content (no asset bytes) and its assets, from its native file. */
function canvasRecordsOf(json: string) {
  using canvas = Canvas.fromJson(json);
  return {
    content: canvas.toJson({ assetData: false }),
    assets: canvas.assets().map((a) => ({ id: a.id, asset: addAsset(canvas.assetBytes(a.id)) })),
  };
}

/**
 * Every link to this workbook's tabs in this JSON, pointed at the new workbook and its tabs.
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
  const tabs = await Promise.all(
    (await listBookFiles(book)).map(async (t) => (t.sheet ? t : ((await readFile(t.id)) ?? t))),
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
export async function openWorkbookFile(file: WorkbookFile) {
  const loaders: Promise<void>[] = [loadBook()];
  if (file.tabs.some((t) => canvasKind(t.kind))) loaders.push(loadCanvas());
  if (file.tabs.some((t) => slidesKind(t.kind))) loaders.push(loadSlides());
  await Promise.all(loaders);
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
  await Promise.all([loadBook(), loadSheets()]);
  using imported = Sheets.fromJson(content);
  const ids = new Set(imported.sheets().map((s) => s.id));
  const makeTabs = (
    book: string,
    bookName: string,
    createdAt: number,
    offset: number,
    sheets: ReturnType<Sheets['sheets']>,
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
      let merged: string;
      if (snapshot)
        merged = Sheets.appendImported(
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
  await run(
    'readwrite',
    (tx) => {
      const workbooks = tx.objectStore(WORKBOOKS);
      const tabs = tx.objectStore(TABS);
      const checkpoints = tx.objectStore(CHECKPOINTS);
      const assets = tx.objectStore(ASSETS);
      for (const record of records) {
        if (record.kind === 'sheets') {
          checkpoints.put({
            id: record.id,
            book: record.book,
            engine: 'sheets',
            revision: 0,
            json: record.content,
            updatedAt: record.updatedAt,
          } satisfies CheckpointRecord);
        } else {
          tabs.put(toTabRecord(record));
          if (!record.sheet) {
            checkpoints.put({
              id: record.id,
              book: record.book,
              engine: engineForKind(record.kind),
              revision: 0,
              json: record.content,
              ...(record.assets && { assets: record.assets }),
              updatedAt: record.updatedAt,
            } satisfies CheckpointRecord);
          }
        }
      }
      workbooks.put(newBookRecord(active.book, records));
      keepPictures(
        assets,
        active.book,
        ...records.map((r) => (r.assets ? JSON.stringify(r.assets) : r.content)),
      );
      return () => undefined;
    },
    [WORKBOOKS, TABS, CHECKPOINTS, ASSETS],
  );
  announce(active.id, active.updatedAt, { book: active.book });
  return active;
}

/** The lightweight tab records of a workbook, without the grids'. */
function workbookRecords(book: string): Promise<StoredDocument[]> {
  return listBookFiles(book);
}

/** A tab as the book has it, with its metadata and dates. */
function tabRecord(
  book: string,
  bookName: string,
  t: Tab,
  at: number,
  record: StoredDocument | undefined,
): StoredDocument {
  // The app stores the built-in kinds; a document keeps what its record says it is.
  const kind =
    t.kind === 'sheet' ? ('sheet' as const) : assetTabKind(t.kind) ? t.kind : record?.kind;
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
  if (t.part) doc.sheet = t.part;
  return doc;
}

/** A record as a book tab (CHANGE-BOOK-001). */
function tabOf(doc: StoredDocument): Tab {
  return {
    id: doc.id,
    kind: bookKind(doc),
    name: doc.name,
    ...(doc.sheet && { part: doc.sheet }),
    ...(doc.group && { group: { id: doc.group.id, name: doc.group.name } }),
    ...(doc.color && { color: doc.color }),
    ...(doc.hidden && doc.sheet && { hidden: true }),
  };
}

/** Applies the grids' reverses of a tab structure function's trial, as accepted. */
function takeBack(grids: Sheets, reverse: SheetOp[], last: string | undefined) {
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

type GridHandle = Pick<Sheets, 'sheets' | 'apply' | 'toJson' | 'structureProtected'>;

/**
 * Changes the workbook's tabs as one change of its log (CHANGE-LOG-008).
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
    let scratch: Sheets | undefined;
    const ops: SheetOp[] = [];
    const reverse: SheetOp[] = [];
    const last = live?.lastChange();
    const handle = (wbk: Sheets): GridHandle => ({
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
    const grid = () => handle(live ?? (scratch ??= Sheets.create()));
    try {
      let result: T;
      let final: StoredDocument[];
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

/** Deletes a workbook cleanly across all 7 IndexedDB v2 stores in one atomic transaction. */
export async function deleteWorkbook(book: string) {
  const gone = await run(
    'readwrite',
    (tx) => {
      const workbooks = tx.objectStore(WORKBOOKS);
      const tabs = tx.objectStore(TABS);
      const checkpoints = tx.objectStore(CHECKPOINTS);
      const chunks = tx.objectStore(CHUNKS);
      const logs = tx.objectStore(LOGS);
      const versions = tx.objectStore(VERSIONS);
      const assets = tx.objectStore(ASSETS);
      let deleted: TabRecord[] = [];
      const req: IDBRequest<TabRecord[]> = tabs.index(BY_BOOK).getAll(IDBKeyRange.only(book));
      req.onsuccess = () => {
        deleted = req.result;
        for (const tab of deleted) tabs.delete(tab.id);
      };
      deleteByIndex(checkpoints, BY_BOOK, book);
      deleteByIndex(chunks, BY_BOOK, book);
      deleteByIndex(versions, BY_BOOK, book);
      deleteByIndex(assets, BY_BOOK, book);
      logs.delete(logRange(book));
      workbooks.put({ id: bookKey(book), kind: 'book-model', deleted: true } satisfies DeletedBook);
      return () => deleted;
    },
    ALL_STORES,
  );
  storedPictures.delete(book);
  const now = Date.now();
  for (const doc of gone) {
    announce(doc.id, now, { book, deleted: true });
  }
}

async function setImportNote(id: string, note: string) {
  await run(
    'readwrite',
    (tx) => {
      const store = tx.objectStore(TABS);
      const req: IDBRequest<TabRecord | undefined> = store.get(id);
      req.onsuccess = () => {
        if (!req.result) return;
        req.result.importNote = note;
        store.put(req.result);
      };
      return () => undefined;
    },
    [TABS],
  );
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
      file.createdAt = Math.min(...docs.map((doc) => doc.createdAt));
      put(file, { tab: docs.length });
      return file;
    }),
  );
}

export const sheetsId = (book: string) => book + '/sheets';

// Content-addressed binary assets (pictures, canvas/slides media) stored in `ASSETS` indexed by `book`.

/** A picture or media asset's bytes, stored once per workbook. */
export type PictureAssetRecord = {
  id: string;
  book: string;
  kind: 'picture-asset';
  asset: string;
  bytes: Blob;
};

export const pictureAssetId = (book: string, asset: string) => book + '/picture-asset/' + asset;

/** The pictures each workbook has records of, as this page last read or wrote them. */
const storedPictures = new Map<string, Set<string>>();
const loadingPictures = new Map<string, Promise<void>>();

/** Where a workbook's asset bytes come from when its store lacks them. */
export type AssetSource = (asset: string) => Promise<Uint8Array | undefined>;
const assetSources = new Map<string, AssetSource>();
const FETCH_AT_ONCE = 6;
type Fetch = { key: string; start: () => void };
const waiting: Fetch[] = [];
const fetches = new Map<string, Promise<void>>();
let fetching = 0;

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

/** Puts an asset's bytes in the workbook's `ASSETS` store. */
export async function storeAsset(book: string, asset: string, bytes: Uint8Array): Promise<void> {
  await run(
    'readwrite',
    (tx) => {
      tx.objectStore(ASSETS).put({
        id: pictureAssetId(book, asset),
        book,
        kind: 'picture-asset',
        asset,
        bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
      } satisfies PictureAssetRecord);
      tx.addEventListener('complete', () => markPictureStored(book, asset));
      return () => undefined;
    },
    [ASSETS],
  );
}

/**
 * Fetches the bytes of those `assets` the workbook's store lacks from where its session follows,
 * and stores them.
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
  const have = await run(
    'readonly',
    (tx) => {
      const store = tx.objectStore(ASSETS);
      const keys = wanted.map((asset) => store.getKey(pictureAssetId(book, asset)));
      return () => new Set(wanted.filter((_, i) => keys[i]?.result !== undefined));
    },
    [ASSETS],
  );
  for (const asset of have) markPictureStored(book, asset);
  const jobs: Promise<void>[] = [];
  for (const asset of wanted) {
    if (have.has(asset)) continue;
    const key = pictureAssetId(book, asset);
    const running = fetches.get(key);
    if (running) {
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
  const record = await run(
    'readonly',
    (tx) => {
      const req: IDBRequest<PictureAssetRecord | undefined> = tx
        .objectStore(ASSETS)
        .get(pictureAssetId(book, asset));
      return () => req.result;
    },
    [ASSETS],
  );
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
 * change naming them applied.
 */
export async function loadPictureAssetIds(book: string, ids?: readonly string[]): Promise<void> {
  const missing = () =>
    ids === undefined ? undefined : new Set(ids.filter((asset) => assetBytes(asset) === undefined));
  if (missing()?.size === 0) return;
  if (ids) await fetchMissingAssets(book, [...(missing() ?? [])], { first: true });
  await loadingPictures.get(book)?.catch(() => undefined);
  const wanted = missing();
  if (wanted?.size === 0) return;
  const prefix = pictureAssetId(book, '').length;
  const loading = run(
    'readonly',
    (tx) => {
      const store = tx.objectStore(ASSETS);
      const records: PictureAssetRecord[] = [];
      const keys = store.index(BY_BOOK).getAllKeys(IDBKeyRange.only(book));
      keys.addEventListener('success', () => {
        for (const key of keys.result) {
          const asset = String(key).slice(prefix);
          if (wanted ? !wanted.has(asset) : assetBytes(asset) !== undefined) continue;
          const request: IDBRequest<PictureAssetRecord | undefined> = store.get(key);
          request.addEventListener('success', () => {
            if (request.result) records.push(request.result);
          });
        }
      });
      return () => ({ records, keys: keys.result.map(String) });
    },
    [ASSETS],
  )
    .then(async ({ records, keys }) => {
      for (const key of keys) markPictureStored(book, key.slice(prefix));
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
 * Writes, in the caller's `ASSETS` store transaction, the bytes of the pictures `ids` names that
 * the workbook has no record of yet.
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
      book,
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

/** Adds an HTML tab (HTML-TAB-001, HTML-TAB-002). */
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

/** Adds a slides tab after the last tab (SLIDES-TAB-003, SLIDES-TAB-005). */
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
 * A canvas/slides tab's asset bytes by asset id from the workbook's `ASSETS` store.
 */
export async function readCanvasAssets(
  tab: string | Pick<FileRecord, 'id' | 'book' | 'assets'>,
  only?: readonly string[],
  { later }: { later?: ReadonlySet<string> | undefined } = {},
): Promise<Map<string, Uint8Array>> {
  if (only && only.length === 0) return new Map();
  let record: Pick<FileRecord, 'id' | 'book' | 'assets'> | undefined;
  if (typeof tab === 'string') {
    const read = await run(
      'readonly',
      (tx) => {
        const cpReq: IDBRequest<CheckpointRecord | undefined> = tx
          .objectStore(CHECKPOINTS)
          .get(tab);
        return () => cpReq.result;
      },
      [CHECKPOINTS],
    );
    if (read) {
      record = { id: read.id, book: read.book, ...(read.assets && { assets: read.assets }) };
    }
  } else {
    record = tab;
  }
  if (!record) return new Map();
  const wanted = only && new Set(only);
  const out = new Map<string, Uint8Array>();
  const stored: CanvasAsset[] = [];
  for (const entry of record.assets ?? []) {
    if (wanted && !wanted.has(entry.id)) continue;
    const bytes = assetBytes(entry.asset);
    if (bytes) out.set(entry.id, bytes);
    else stored.push(entry);
  }
  if (!stored.length) return out;
  await fetchMissingAssets(
    record.book,
    stored.filter((entry) => !later?.has(entry.id)).map((entry) => entry.asset),
    { first: true },
  );
  const read = await run(
    'readonly',
    (tx) => {
      const store = tx.objectStore(ASSETS);
      const reqs = stored.map(
        ({ asset }) =>
          store.get(pictureAssetId(record.book, asset)) as IDBRequest<
            PictureAssetRecord | undefined
          >,
      );
      return () => reqs.map((r) => r.result);
    },
    [ASSETS],
  );
  for (const [i, entry] of stored.entries()) {
    const kept = read[i];
    if (kept) out.set(entry.id, new Uint8Array(await kept.bytes.arrayBuffer()));
  }
  return out;
}

export async function addSheet(
  book: string,
  pasted?: string,
  before?: string,
  move?: { chart: Chart; name: string },
) {
  await loadSheets();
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

export function newGroupName(docs: FileRecord[]) {
  const used = new Set(groupsOf(docs).map((g) => g.name.toLowerCase()));
  for (let n = 1; ; n++) if (!used.has('group ' + n)) return 'Group ' + n;
}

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
    reorder(rest, put);
    return group;
  });
}

export function setDocumentColor(book: string, id: string, color: string | null | undefined) {
  return editWorkbook(book, (docs, put) => {
    const doc = found(docs.find((d) => d.id === id));
    if ((doc.color ?? null) !== (color ?? null)) put(doc, { color: color ?? null });
  });
}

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

export function moveGroup(book: string, group: string, before: string) {
  return editWorkbook(book, (docs, put) => {
    const members = docs.filter((d) => d.group?.id === group);
    if (members.some((d) => d.id === before)) return;
    const rest = docs.filter((d) => d.group?.id !== group);
    const at = rest.findIndex((d) => d.id === before);
    const from = docs.indexOf(found(members[0]));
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
  const latest = await readFile(id);
  return duplicateTab(book, id, latest?.sheet ? undefined : latest);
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
    if (doc === docs.at(-1)) put(found(remaining[0]));
  });
  await prunePictures(book);
  return removed;
}

/**
 * Deletes the asset records of a workbook that none of its checkpoints, versions, or logs name
 * any more (CHANGE-ASSET-002), using indexed per-book reads (zero full-DB scans).
 */
async function prunePictures(book: string) {
  const gone = await run(
    'readwrite',
    (tx) => {
      const cpsReq: IDBRequest<CheckpointRecord[]> = tx
        .objectStore(CHECKPOINTS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      const versionsReq: IDBRequest<VersionRecord[]> = tx
        .objectStore(VERSIONS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      const logsReq: IDBRequest<LogRecord[]> = tx.objectStore(LOGS).getAll(logRange(book));
      const assetsStore = tx.objectStore(ASSETS);
      const assetKeysReq: IDBRequest<IDBValidKey[]> = assetsStore
        .index(BY_BOOK)
        .getAllKeys(IDBKeyRange.only(book));
      const deleted: string[] = [];
      let pending = 4;
      const done = () => {
        if (--pending !== 0) return;
        const named = new Set<string>();
        for (const cp of cpsReq.result) {
          for (const id of cp.assetIds ?? []) named.add(id);
          for (const a of cp.assets ?? []) named.add(a.asset);
          if (cp.json) for (const id of namedAssets(cp.json)) named.add(id);
        }
        for (const v of versionsReq.result) {
          for (const a of v.assets ?? []) named.add(a.asset);
          for (const id of namedAssets(v.content)) named.add(id);
        }
        if (logsReq.result.length) {
          for (const id of namedAssets(JSON.stringify(logsReq.result))) named.add(id);
        }
        const prefix = pictureAssetId(book, '').length;
        for (const key of assetKeysReq.result) {
          const asset = String(key).slice(prefix);
          if (named.has(asset)) continue;
          assetsStore.delete(key);
          deleted.push(asset);
        }
      };
      cpsReq.onsuccess = done;
      versionsReq.onsuccess = done;
      logsReq.onsuccess = done;
      assetKeysReq.onsuccess = done;
      return () => deleted;
    },
    [CHECKPOINTS, VERSIONS, LOGS, ASSETS],
  );
  if (!gone.length) return;
  for (const asset of gone) storedPictures.get(book)?.delete(asset);
  announce(pictureAssetId(book, ''), Date.now(), { book, pictures: 'pruned' });
}

export async function copyWorkbook(book: string, active: string) {
  const { value, grids } = await withWorkbook(book, async (wb) => {
    await wb.flush();
    if (wb.book.value.tabs.some((t) => t.kind === 'sheet') && !wb.grids) await wb.loadGrids();
    return { value: wb.book.value, grids: wb.grids?.toJson() };
  });
  const stored = await workbookRecords(book);
  const latest = await Promise.all(stored.map(async (r) => (r.sheet ? r : await latestTab(r))));
  const records = new Map(latest.map((r) => [r.id, r]));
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
      ...newRecord(newBook, bookName, '', relinked(grids, book, newBook, ids)),
      id: sheetsId(newBook),
      name: '',
      tab: -1,
      kind: 'sheets',
      createdAt: now,
      updatedAt: now,
    });
  const id = found(ids.get(active));
  await storeNewWorkbook(found(copies.find((c) => c.id === id)), copies);
  await copyPictureAssets(book, newBook);
  return { book: newBook, id };
}

/** The copy of a workbook gets its own records of the assets it names. */
async function copyPictureAssets(from: string, to: string): Promise<void> {
  await run(
    'readwrite',
    (tx) => {
      const store = tx.objectStore(ASSETS);
      const request: IDBRequest<PictureAssetRecord[]> = store
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(from));
      request.addEventListener('success', () => {
        for (const record of request.result) {
          store.put({ ...record, id: pictureAssetId(to, record.asset), book: to });
        }
      });
      return () => undefined;
    },
    [ASSETS],
  );
}

export function dismissImportNote(id: string) {
  return run(
    'readwrite',
    (tx) => {
      const store = tx.objectStore(TABS);
      const req: IDBRequest<TabRecord | undefined> = store.get(id);
      req.onsuccess = () => {
        if (!req.result) return;
        delete req.result.importNote;
        store.put(req.result);
      };
      return () => undefined;
    },
    [TABS],
  );
}

/** Saves an explicit historical version snapshot into the separate `VERSIONS` store. */
export async function saveSheetVersion(
  owner: string,
  book?: string,
  content?: string,
  assets?: CanvasAsset[],
): Promise<{ kept: boolean; versions: SheetVersion[] }> {
  const resolvedBook =
    book ?? (owner.endsWith('/sheets') ? owner.slice(0, -'/sheets'.length) : undefined);
  let snapshot = content;
  let ownerBook = resolvedBook;
  if (snapshot === undefined || !ownerBook) {
    const file = found(await readFile(owner));
    snapshot ??= file.content;
    ownerBook ??= file.book;
  }
  const now = Date.now();
  return run(
    'readwrite',
    (tx) => {
      let result: { kept: boolean; versions: SheetVersion[] } = { kept: false, versions: [] };
      saveVersionInTx(tx.objectStore(VERSIONS), owner, ownerBook, snapshot, now, assets, (res) => {
        result = res;
      });
      return () => result;
    },
    [VERSIONS],
  );
}

/** A chart as `addChart` takes it: its place in the stack is the workbook's to give. */
function withoutZ<T extends { z?: number }>(object: T): Omit<T, 'z'> {
  const { z: _z, ...rest } = object;
  return rest;
}
