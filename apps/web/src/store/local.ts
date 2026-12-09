// The local backend (spec/changes "The backend", decision 0038): a workbook's log of changes
// kept in the device's database, beside the records the rest of the app reads. Each tab's
// record keeps its content at a revision; `<book>/book` keeps the book model, the latest
// revision and the revision each engine's content is at; `<book>/log/<revision>` keeps each
// accepted change. Other pages are told of accepted changes by `BroadcastChannel`.

import { addAsset, Document, loadCore, namedAssets } from '@usual-office/core';
import type {
  Accepted,
  AssetStore,
  Backend,
  CanvasAsset,
  CommitNote,
  CommitResult,
  Content,
  WorkbookSession,
  WorkbookSummary,
} from '@usual-office/core/backend';
import {
  applyChange,
  Book,
  partOf,
  type BookValue,
  type Change,
  type Tab,
} from '@usual-office/core/book';
import { Canvas, type Op as CanvasOp } from '@usual-office/core/canvas';
import { Access, type Op as SheetOp, Workbook } from '@usual-office/core/sheets';

import {
  announce,
  canvasAssetRange,
  canvasKind,
  deleteWorkbook,
  fetchMissingAssets,
  isDocumentKey,
  keepPictureAssetIds,
  keepPictures,
  keepSheetVersion,
  listFiles,
  loadPictureAssetIds,
  loadPictureAssets,
  markPictureStored,
  newRecord,
  pictureAssetId,
  pictureAssetRange,
  pictureStored,
  readCanvasAssets,
  readStoreRecords,
  readStoredFile,
  saveSheetEdits,
  sheetBackupIds,
  sheetEditRange,
  setAssetSource,
  sheetsId,
  storeAsset,
  workbookDocuments,
  type FileRecord,
  type HistoryEntry,
  type SaveNotice,
  type SheetVersion,
  type StoredDocument,
} from '../storage.ts';
import { awaitPluginsReady, plugins, type Snapshot, type Upstream } from '../plugins.ts';
import { bookKey, FILES, logKey, logRange, run } from './db.ts';

/** `<book>/book`: the book model and the revisions of the log and of each engine's content. */
export type BookRecord = {
  id: string;
  kind: 'book-model';
  revision: number;
  book: BookValue;
  /** The revision each engine's content is at (`book`, `sheets` or a tab's ID); 0 if absent. */
  contents: Record<string, number>;
  /** The IDs of the latest changes accepted, oldest first (CHANGE-LOG-010). */
  recent?: string[];
  /** 2 once documents, canvas and HTML tabs are kept by the log too; absent before. */
  version?: number;
};
/** The book record's version: documents, canvas and HTML tabs kept by the log. */
const VERSION = 2;
/** What `<book>/book` keeps of a deleted workbook, so a closing page's write of one of its
 * records is deleted again rather than opened as a workbook saved before the log. */
type DeletedBook = { id: string; kind: 'book-model'; deleted: true };
/** `<book>/log/<revision>`: one accepted change. No `book` field: lists never see it. */
type LogRecord = Accepted & { id: string; kind: 'log'; at: number };

const logAfter = (book: string, revision: number) =>
  IDBKeyRange.bound(logKey(book, revision + 1), `${book}/log/￿`);
/** Changes are kept this long after every engine has folded them, for pages asleep. */
const KEEP_MS = 10 * 60_000;
/** How many accepted change IDs the book record keeps. */
const RECENT = 1000;
/** A grids version is kept at most this often while editing (as Excel's AutoSave). */
const VERSION_MS = 300_000;

const ASSET_ID = /^[0-9a-f]{64}$/;

function addJsonAssets(json: string, out: Set<string>): void {
  if (!json.includes('asset')) return;
  for (const id of namedAssets(json)) out.add(id);
}

function addObjectAssets(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    addJsonAssets(value, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) addObjectAssets(value[i], out);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'asset' && typeof v === 'string' && ASSET_ID.test(v)) out.add(v);
    else addObjectAssets(v, out);
  }
}

function addContentAssets(
  content: { json: string; assets?: CanvasAsset[] },
  out: Set<string>,
): void {
  addJsonAssets(content.json, out);
  if (content.assets) {
    for (const entry of content.assets) {
      if (ASSET_ID.test(entry.asset)) out.add(entry.asset);
    }
  }
}

function addChangeAssets(change: Change, out: Set<string>): void {
  for (const part of change.parts) {
    if (part.kind === 'book') continue;
    if (part.kind === 'sheets') {
      for (const op of part.ops) {
        if (op.type === 'pasteSheet') addJsonAssets(op.snapshot, out);
        else if (op.type === 'replaceWorkbook') addJsonAssets(op.file, out);
        else if (op.type === 'setDrawing' || op.type === 'restore') addObjectAssets(op, out);
      }
      continue;
    }
    addObjectAssets(part.ops, out);
  }
}

/** Asset IDs named by changes (and any created tab contents) without double-escaping large JSON. */
export function collectChangeAssets(changes: readonly Change[]): string[] {
  const out = new Set<string>();
  for (const change of changes) addChangeAssets(change, out);
  return [...out];
}

/** Asset IDs named by accepted log entries (changes + created contents) without full JSON.stringify. */
export function collectAcceptedAssets(entries: readonly Accepted[]): string[] {
  const out = new Set<string>();
  for (const entry of entries) {
    addChangeAssets(entry.change, out);
    if (entry.created) {
      for (const content of entry.created) addContentAssets(content, out);
    }
  }
  return [...out];
}

function collectSnapshotAssets(
  contents: readonly { json: string; assets?: CanvasAsset[] }[],
  changes: readonly Accepted[],
): string[] {
  const out = new Set<string>();
  for (const content of contents) addContentAssets(content, out);
  for (const entry of changes) {
    addChangeAssets(entry.change, out);
    if (entry.created) {
      for (const content of entry.created) addContentAssets(content, out);
    }
  }
  return [...out];
}

function collectCommitAssets(
  changes: readonly Change[],
  notes: readonly (CommitNote | undefined)[],
): string[] {
  const out = new Set<string>();
  for (const change of changes) addChangeAssets(change, out);
  for (const note of notes) {
    if (note?.created) {
      for (const content of note.created) addContentAssets(content, out);
    }
  }
  return [...out];
}

/** Reads only the specified tab record IDs inside the caller's transaction (no full-DB scan). */
function readTabRecords(
  store: IDBObjectStore,
  ids: Iterable<string>,
  onDone: (records: StoredDocument[]) => void,
): void {
  const keys = [...new Set(ids)];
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
}

type WarmSnapshot = {
  record: BookRecord;
  sheets?: { revision: number; record: StoredDocument } | undefined;
  contents: Map<string, { revision: number; json: string; assets?: CanvasAsset[] }>;
  changes: Accepted[];
};

const CHANNEL = 'usual-office-workbook-log';
type LogMessage = { book: string; accepted: Accepted[] };
type Follower = { session: object; listener: (accepted: readonly Accepted[]) => void };
const followers = new Map<string, Set<Follower>>();
const warmSessions = new Map<string, Set<() => void>>();
let channel: BroadcastChannel | undefined;

function invalidateWarm(book: string) {
  const set = warmSessions.get(book);
  if (!set) return;
  for (const clear of set) clear();
}

function tell(book: string, accepted: Accepted[], from?: object) {
  invalidateWarm(book);
  for (const follower of followers.get(book) ?? [])
    if (follower.session !== from) follower.listener(structuredClone(accepted));
}

function listen(): BroadcastChannel {
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener('message', ({ data }: MessageEvent<LogMessage>) =>
      tell(data.book, data.accepted),
    );
  }
  return channel;
}

function kindOf(record: FileRecord): Tab['kind'] {
  if (record.sheet) return 'sheet';
  if (canvasKind(record.kind)) return record.kind;
  return 'document';
}

/** The book of a workbook saved before the log, from its tab records (CHANGE-LOG-009). */
export function bookOf(book: string, records: FileRecord[]): BookValue {
  const tabs = workbookDocuments(records, book).filter((r) => r.kind !== 'sheets');
  return {
    id: book,
    name: tabs[0]?.bookName ?? 'Untitled workbook',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    tabs: tabs.map((t) => ({
      id: t.id,
      kind: kindOf(t),
      name: t.name,
      ...(t.sheet && { sheet: t.sheet }),
      ...(t.group && { group: { id: t.group.id, name: t.group.name } }),
      ...(t.color && { color: t.color }),
      ...(t.hidden && t.sheet && { hidden: true }),
    })),
  };
}

/** The book model of a book value, its groups left out if they break a rule (records an
 * earlier version left with a group split apart open without their groups, not at all). */
export function checkedBook(value: BookValue): Book {
  try {
    return Book.from(value);
  } catch {
    const tabs = value.tabs.map((tab) => {
      const loose = { ...tab };
      delete loose.group;
      return loose;
    });
    return Book.from({ ...value, tabs });
  }
}

/** The record an engine's content is kept in. */
const contentKey = (book: string, of: string) => (of === 'sheets' ? sheetsId(book) : of);

const isBook = (record: BookRecord | DeletedBook | undefined): record is BookRecord =>
  !!record && !('deleted' in record);

function failed(tx: IDBTransaction, reject: (error: unknown) => void) {
  return (error: unknown) => {
    reject(error);
    tx.abort();
  };
}

const entryOf = ({ revision, change, created, history }: LogRecord): Accepted => ({
  revision,
  change,
  ...(created && { created }),
  ...(history && { history }),
});

/** Writes each tab record as the book has it: name, place, group, colour, hidden state; adds
 * the records of tabs it added and deletes those of tabs it removed, and the grids' record
 * when no sheet tab is left. `create`: whether a tab with no record gets one (one the change
 * added); otherwise only a sheet tab's, whose content is the grids'. Answers the notices. */
function syncRecords(
  store: IDBObjectStore,
  value: BookValue,
  records: StoredDocument[],
  created: ReadonlyMap<string, Content>,
  create = true,
  captured?: { sheets?: StoredDocument },
): SaveNotice[] {
  const notices: SaveNotice[] = [];
  const now = Date.now();
  const existing = workbookDocuments(records, value.id).filter((r) => r.kind !== 'sheets');
  const byId = new Map(existing.map((r) => [r.id, r]));
  const createdAt = Math.min(now, ...existing.map((r) => r.createdAt));
  for (const [tab, t] of value.tabs.entries()) {
    const was = byId.get(t.id);
    byId.delete(t.id);
    const fields = {
      name: t.name,
      bookName: value.name,
      tab,
      group: t.group ?? null,
      color: t.color ?? null,
    };
    if (!was) {
      if (!create && t.kind !== 'sheet') continue;
      const content = created.get(t.id);
      const record: StoredDocument = {
        ...newRecord(value.id, value.name, t.name, content?.json ?? ''),
        ...fields,
        id: t.id,
        createdAt,
        ...(t.kind === 'sheet' && { kind: 'sheet' as const, sheet: t.sheet }),
        ...((t.kind === 'canvas' || t.kind === 'html') && { kind: t.kind }),
        ...(t.hidden && { hidden: true }),
        ...(content?.assets && { assets: content.assets }),
      };
      store.put(record);
      notices.push({ file: record.id, book: value.id, updatedAt: now, ...fields });
      continue;
    }
    const same =
      was.name === t.name &&
      was.bookName === value.name &&
      was.tab === tab &&
      (was.group?.id ?? null) === (t.group?.id ?? null) &&
      (was.group?.name ?? null) === (t.group?.name ?? null) &&
      (was.color ?? null) === (t.color ?? null) &&
      !!was.hidden === !!t.hidden &&
      (was.sheet ?? null) === (t.sheet ?? null);
    if (same) continue;
    const record: StoredDocument = { ...was, ...fields, hidden: !!t.hidden, updatedAt: now };
    if (!t.hidden) delete record.hidden;
    if (t.sheet) record.sheet = t.sheet;
    store.put(record);
    notices.push({ file: record.id, book: value.id, updatedAt: now, ...fields });
  }
  for (const removed of byId.values()) {
    store.delete(removed.id);
    if (canvasKind(removed.kind))
      store.delete(
        IDBKeyRange.bound(removed.id + '/canvas-asset/', removed.id + '/canvas-asset/￿'),
      );
    notices.push({ file: removed.id, book: value.id, updatedAt: now, deleted: true });
  }
  const grids = created.get('sheets');
  if (grids !== undefined) {
    const record: StoredDocument = {
      ...newRecord(value.id, value.name, '', grids.json),
      id: sheetsId(value.id),
      kind: 'sheets',
      tab: -1,
      createdAt,
    };
    store.put(record);
    if (captured) captured.sheets = record;
  } else if (!value.tabs.some((t) => t.kind === 'sheet')) store.delete(sheetsId(value.id));
  return notices;
}

/**
 * Writes accepted changes, which follow on from the record's revision, into the log: their
 * book parts applied to the book, the revision of each new tab's content kept, the record
 * moved to the last of them. Throws when a book part does not apply. Answers what the tab
 * records need.
 */
function writeEntries(
  store: IDBObjectStore,
  id: string,
  record: BookRecord,
  entries: readonly Accepted[],
): { created: Map<string, Content>; structure: boolean; value: BookValue } {
  const now = Date.now();
  using book = Book.from(record.book);
  const created = new Map<string, Content>();
  let structure = false;
  for (const entry of entries) {
    for (const part of entry.change.parts)
      if (part.kind === 'book') {
        book.apply(part.ops);
        structure = true;
      }
    for (const content of entry.created ?? []) {
      created.set(content.of, content);
      record.contents[content.of] = entry.revision;
    }
    store.put({
      ...entry,
      id: logKey(id, entry.revision),
      kind: 'log',
      at: now,
    } satisfies LogRecord);
  }
  // The bytes of the pictures and canvas assets the changes bring (CHANGE-ASSET-001,
  // CHANGE-ASSET-003), those the page has and the store not yet.
  keepPictureAssetIds(store, id, collectAcceptedAssets(entries));
  const latest = entries.at(-1)?.revision ?? record.revision;
  record.revision = latest;
  record.book = book.value;
  record.contents.book = latest;
  record.recent = [...(record.recent ?? []), ...entries.map((e) => e.change.id)].slice(-RECENT);
  store.put(record);
  return { created, structure, value: book.value };
}

/**
 * A book record of an earlier version: its documents', canvases' and HTML tabs' content was
 * saved whole, so it is their content at the latest revision (CHANGE-LOG-009). Answers whether
 * it changed.
 */
function upgrade(record: BookRecord): boolean {
  if ((record.version ?? 1) >= VERSION) return false;
  for (const tab of record.book.tabs)
    if (tab.kind !== 'sheet')
      record.contents[tab.id] = Math.max(record.contents[tab.id] ?? 0, record.revision);
  record.version = VERSION;
  return true;
}

/** The engines a workbook's content is kept for: the book, the grids, each other tab. */
function engines(value: BookValue): Set<string> {
  const all = new Set(['book']);
  for (const tab of value.tabs) all.add(tab.kind === 'sheet' ? 'sheets' : tab.id);
  return all;
}

/** How many changes one fold lets go of at most. */
const TRIM = 200;

/**
 * Lets go of the oldest changes every engine's content has folded, kept a while for pages
 * asleep (CHANGE-LOG-006), in the caller's transaction. Only a run from the first is let go, so
 * the log has no gap; the engines' content is then at the last change let go, which none of the
 * changes after their content's revision touched.
 */
function trim(store: IDBObjectStore, record: BookRecord, now: number) {
  const book = record.book.id;
  const kept = engines(record.book);
  const at = (engine: string) => record.contents[engine] ?? 0;
  const req: IDBRequest<LogRecord[]> = store.getAll(logRange(book), TRIM);
  req.onsuccess = () => {
    let upTo = 0;
    for (const entry of req.result) {
      const folded =
        at('book') >= entry.revision &&
        entry.change.parts.every((p) => !kept.has(partOf(p)) || at(partOf(p)) >= entry.revision);
      if (!folded || now - entry.at <= KEEP_MS) break;
      store.delete(entry.id);
      upTo = entry.revision;
    }
    if (!upTo) return;
    for (const engine of kept) record.contents[engine] = Math.max(at(engine), upTo);
    store.put(record);
  };
}

/** Applies the sheets parts of accepted changes to grids, as their authors did. */
export function applySheets(grids: Workbook, changes: readonly Accepted[]): void {
  const batch: { id: string; time: Change['time']; ops: SheetOp[] }[] = [];
  for (const { change } of changes)
    for (const part of change.parts)
      if (part.kind === 'sheets') batch.push({ id: change.id, time: change.time, ops: part.ops });
  if (!batch.length) return;
  const own = grids.swapAccess(Access.accepted());
  try {
    grids.applyAccepted(batch);
  } finally {
    grids.swapAccess(own).free();
  }
}

export class LocalSession implements WorkbookSession {
  readonly id: string;
  readonly assets: AssetStore;
  #follows = new Set<Follower>();
  /** The log this workbook follows, if a plugin gives one (CHANGE-BACKEND-003). */
  #up: Upstream | undefined;
  #unfollowUp: (() => void) | undefined;
  /** The upstream the workbook's missing asset bytes are fetched from, and its undoing. */
  #sourced: { up: Upstream; stop: () => void } | undefined;
  /** Writes of the upstream's changes, one after another. */
  #taking: Promise<unknown> = Promise.resolve();
  /** Short-lived in-memory snapshot cache populated by `#write` to avoid reading back what was
   * just written into IndexedDB; cleared immediately on consumption or any mutation. */
  #warm: WarmSnapshot | undefined;

  #clearWarm = (): void => {
    if (!this.#warm) return;
    this.#warm = undefined;
    const set = warmSessions.get(this.id);
    set?.delete(this.#clearWarm);
    if (set?.size === 0) warmSessions.delete(this.id);
  };

  #setWarm(warm: WarmSnapshot): void {
    this.#warm = warm;
    let set = warmSessions.get(this.id);
    if (!set) {
      set = new Set();
      warmSessions.set(this.id, set);
    }
    set.add(this.#clearWarm);
  }

  constructor(id: string) {
    this.id = id;
    const book = id;
    const up = () => this.#up;
    this.assets = {
      async put(bytes) {
        // The page keeps them too: a change naming them is applied here (CHANGE-ASSET-003).
        const asset = addAsset(bytes);
        await up()?.assets.put(asset, bytes);
        if (pictureStored(book, asset)) return asset;
        await run('readwrite', (tx) => {
          tx.objectStore(FILES).put({
            id: pictureAssetId(book, asset),
            kind: 'picture-asset',
            asset,
            bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
          });
          tx.addEventListener('complete', () => markPictureStored(book, asset));
          return () => undefined;
        });
        return asset;
      },
      async get(asset) {
        const record = await run('readonly', (tx) => {
          const req: IDBRequest<{ bytes: Blob } | undefined> = tx
            .objectStore(FILES)
            .get(pictureAssetId(book, asset));
          return () => req.result;
        });
        if (record) return new Uint8Array(await record.bytes.arrayBuffer());
        const bytes = await up()?.assets.get(asset);
        if (bytes) await storeAsset(book, asset, bytes);
        return bytes;
      },
      async has(ids) {
        const keys = await run('readonly', (tx) => {
          const req = tx.objectStore(FILES).getAllKeys(pictureAssetRange(book));
          return () => req.result.map(String);
        });
        const have = new Set(keys.map((k) => k.slice(pictureAssetId(book, '').length)));
        return new Set(ids.filter((asset) => have.has(asset)));
      },
    };
  }

  /** The book record, made from the tab records the first time (CHANGE-LOG-009), and the tab
   * records written again as it has them: a closing page may have written one as it last knew
   * it (`checkpointSave`). */
  async #record(): Promise<BookRecord> {
    let failure: unknown;
    let notices: SaveNotice[] = [];
    const record = await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      let result: BookRecord | undefined;
      const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        const kept = req.result;
        if (kept && !isBook(kept)) {
          failure = new Error('There is no such workbook.');
          // Records a closing page wrote after the workbook was deleted go too.
          readStoreRecords(store, isDocumentKey, (records) => {
            for (const r of workbookDocuments(records, this.id)) store.delete(r.id);
          });
          return;
        }
        readStoreRecords(store, isDocumentKey, (records) => {
          try {
            if (isBook(kept)) {
              result = kept;
              if (upgrade(kept)) store.put(kept);
              notices = syncRecords(store, kept.book, records, new Map(), false);
              return;
            }
            const value = bookOf(this.id, records);
            if (!value.tabs.length) throw new Error('There is no such workbook.');
            // The book model checks the workbook's rules.
            using checked = checkedBook(value);
            const made: BookRecord = {
              id: bookKey(this.id),
              kind: 'book-model',
              revision: 0,
              book: checked.value,
              contents: {},
              version: VERSION,
            };
            result = made;
            // Changes a lost book record left are in the records it is made from: the book and
            // every tab's content are at the last of them (CHANGE-LOG-009).
            const last = store.openKeyCursor(logRange(this.id), 'prev');
            last.onsuccess = () => {
              const key = last.result?.key;
              const revision = key === undefined ? 0 : Number(String(key).split('/').at(-1));
              if (revision > 0) {
                made.revision = revision;
                for (const engine of engines(made.book)) made.contents[engine] = revision;
              }
              store.put(made);
              notices = syncRecords(store, made.book, records, new Map(), false);
            };
          } catch (error) {
            failure = error;
            tx.abort();
          }
        });
      };
      return () => result;
    }).catch((error) => {
      throw failure ?? error;
    });
    if (!record) throw failure ?? new Error('There is no such workbook.');
    for (const { file, updatedAt, ...extra } of notices) announce(file, updatedAt, extra);
    return record;
  }

  async open() {
    this.#up ??= plugins().upstream?.(this.id);
    if (!this.#up && plugins().ready) {
      await awaitPluginsReady();
      this.#up ??= plugins().upstream?.(this.id);
    }
    if (this.#up) {
      this.#fetchFrom(this.#up);
      await this.#pull(this.#up);
    }
    await loadCore();
    if (this.#warm) {
      const { record } = this.#warm;
      return {
        revision: record.revision,
        book: record.book,
        bookRevision: record.contents.book ?? record.revision,
        changes: [],
      };
    }
    const had = await run('readonly', (tx) => {
      const req = tx.objectStore(FILES).count(bookKey(this.id));
      return () => req.result > 0;
    });
    // An earlier version's edits queued for the grids are folded in first, so the book is
    // worked out from the tabs they leave (CHANGE-LOG-009).
    if (!had) await readStoredFile(sheetsId(this.id));
    const record = await this.#record();
    const bookRevision = record.contents.book ?? 0;
    const changes = await this.changesAfter(bookRevision);
    if (!changes) throw new Error('The workbook’s book is behind its log.');
    const revision = changes.at(-1)?.revision ?? record.revision;
    return {
      revision: Math.max(revision, record.revision),
      book: record.book,
      bookRevision,
      changes,
    };
  }

  async content(of: string) {
    const warm = this.#warm?.contents.get(of);
    if (warm) {
      this.#warm?.contents.delete(of);
      if (this.#warm && !this.#warm.sheets && this.#warm.contents.size === 0) {
        // Keep `changes` until the caller finishes replaying if any exist.
        if (!this.#warm.changes.length) this.#clearWarm();
      }
      if (!warm.assets) await loadPictureAssets(this.id, warm.json);
      return {
        revision: warm.revision,
        json: warm.json,
        ...(warm.assets && { assets: warm.assets }),
        history: [] as HistoryEntry[],
      };
    }
    const key = contentKey(this.id, of);
    const sheets = of === 'sheets';
    const backedUp = sheets && sheetBackupIds(key).length > 0;
    // The content, its revision, and any legacy queued edits read in one transaction.
    let read = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const file: IDBRequest<StoredDocument | undefined> = store.get(key);
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      const count = sheets ? store.count(sheetEditRange(key)) : undefined;
      return () => ({
        file: file.result?.book ? file.result : undefined,
        book: book.result,
        queued: count?.result ?? 0,
      });
    });
    if (!read.file) return undefined;
    if (!canvasKind(read.file.kind)) await loadPictureAssets(read.file.book, read.file.content);
    if (read.file.kind === 'sheets' && (read.queued || backedUp || sheetBackupIds(key).length)) {
      await saveSheetEdits(key);
      read = await run('readonly', (tx) => {
        const store = tx.objectStore(FILES);
        const file: IDBRequest<StoredDocument | undefined> = store.get(key);
        const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
        return () => ({
          file: file.result?.book ? file.result : undefined,
          book: book.result,
          queued: 0,
        });
      });
      if (!read.file) return undefined;
    }
    const revision = isBook(read.book) ? (read.book.contents[of] ?? 0) : 0;
    const { content: json, assets, history } = read.file;
    return { revision, json, ...(assets && { assets }), history: history ?? [] };
  }

  /** The grids' record and the revision its content is at, read together. */
  async grids(): Promise<{ revision: number; record: StoredDocument } | undefined> {
    if (this.#warm?.sheets) {
      const entry = this.#warm.sheets;
      this.#warm.sheets = undefined;
      if (!this.#warm.contents.size && !this.#warm.changes.length) this.#clearWarm();
      await loadPictureAssets(this.id, entry.record.content);
      return entry;
    }
    const key = sheetsId(this.id);
    const backedUp = sheetBackupIds(key).length > 0;
    let read = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const file: IDBRequest<StoredDocument | undefined> = store.get(key);
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      const count = store.count(sheetEditRange(key));
      return () => ({
        file: file.result?.book ? file.result : undefined,
        book: book.result,
        queued: count.result,
      });
    });
    if (!read.file) return undefined;
    await loadPictureAssets(read.file.book, read.file.content);
    if (read.file.kind === 'sheets' && (read.queued || backedUp || sheetBackupIds(key).length)) {
      await saveSheetEdits(key);
      read = await run('readonly', (tx) => {
        const store = tx.objectStore(FILES);
        const file: IDBRequest<StoredDocument | undefined> = store.get(key);
        const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
        return () => ({
          file: file.result?.book ? file.result : undefined,
          book: book.result,
          queued: 0,
        });
      });
      if (!read.file) return undefined;
    }
    const revision = isBook(read.book) ? (read.book.contents.sheets ?? 0) : 0;
    return { revision, record: read.file };
  }

  async commit(
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[] = [],
  ): Promise<CommitResult> {
    this.#clearWarm();
    const up = this.#up;
    if (up) return this.#commitUp(up, revision, changes, notes);
    let notices: SaveNotice[] = [];
    let accepted: Accepted[] = [];
    const result = await new Promise<CommitResult>((resolve, reject) => {
      void run(
        'readwrite',
        (tx) => {
          const fail = failed(tx, reject);
          const store = tx.objectStore(FILES);
          let answer: CommitResult | undefined;
          const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
          req.onsuccess = () => {
            const record = req.result;
            if (!isBook(record)) return fail(new Error('Open the workbook before changing it.'));
            if (record.revision !== revision) {
              const after: IDBRequest<LogRecord[]> = store.getAll(logAfter(this.id, revision));
              after.onsuccess = () => {
                const first = after.result[0];
                answer =
                  first?.revision === revision + 1
                    ? { behind: after.result.map(entryOf) }
                    : { folded: true };
              };
              return;
            }
            try {
              const entries: Accepted[] = changes.map((change, i) => {
                const made = notes[i]?.created;
                const history = notes[i]?.history;
                return {
                  revision: revision + 1 + i,
                  change,
                  ...(made?.length && { created: made }),
                  ...(history?.length && { history }),
                };
              });
              const oldTabIds = record.book.tabs.map((t) => t.id);
              const { created, structure, value } = writeEntries(store, this.id, record, entries);
              accepted = entries;
              // Each tab's history is kept with its change and folded with the tab's content.
              if (structure || created.size) {
                readTabRecords(store, [...oldTabIds, ...value.tabs.map((t) => t.id)], (records) => {
                  try {
                    notices = syncRecords(store, value, records, created);
                  } catch (error) {
                    fail(error);
                  }
                });
              }
              answer = { accepted: revision + 1 };
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              answer = { refused: { part: 0, code: 'refused', message } };
              tx.abort();
              resolve(answer);
            }
          };
          return () => answer;
        },
        [FILES],
        { durability: 'strict' },
      ).then((answer) => {
        if (answer) resolve(answer);
      }, reject);
    });
    if ('accepted' in result) {
      const message: LogMessage = { book: this.id, accepted };
      // BroadcastChannel sends only to listeners in this origin.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      listen().postMessage(message);
      tell(this.id, accepted, this);
      for (const { file, updatedAt, ...extra } of notices) announce(file, updatedAt, extra);
    }
    return result;
  }

  async changesAfter(revision: number): Promise<Accepted[] | undefined> {
    if (this.#warm) {
      const { record, changes } = this.#warm;
      if (revision >= record.revision) {
        if (!this.#warm.sheets && !this.#warm.contents.size) this.#clearWarm();
        return [];
      }
      const slice = changes.filter((a) => a.revision > revision);
      if (
        slice.length === record.revision - revision &&
        slice[0]?.revision === revision + 1 &&
        slice.at(-1)?.revision === record.revision
      ) {
        if (!this.#warm.sheets && !this.#warm.contents.size) this.#clearWarm();
        return slice;
      }
    }
    const { after, latest } = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const log: IDBRequest<LogRecord[]> = store.getAll(logAfter(this.id, revision));
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      return () => ({
        after: log.result,
        latest: isBook(book.result) ? book.result.revision : 0,
      });
    });
    if (revision >= latest) return [];
    if (after[0]?.revision !== revision + 1) return this.#up?.changesAfter(revision);
    return after.map(entryOf);
  }

  async accepted(ids: readonly string[]): Promise<Set<string>> {
    const record = await run('readonly', (tx) => {
      const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
        .objectStore(FILES)
        .get(bookKey(this.id));
      return () => req.result;
    });
    const recent = new Set(isBook(record) ? record.recent : []);
    return new Set(ids.filter((id) => recent.has(id)));
  }

  follow(listener: (accepted: readonly Accepted[]) => void): () => void {
    listen();
    const follower = { session: this, listener };
    const all = followers.get(this.id) ?? new Set();
    followers.set(this.id, all);
    all.add(follower);
    this.#follows.add(follower);
    return () => {
      all.delete(follower);
      this.#follows.delete(follower);
    };
  }

  async fold(revision: number, contents: Content[]): Promise<void> {
    for (const { of, json, assets } of contents) {
      if (of === 'book') continue;
      if (of === 'sheets') await this.foldGrids(revision, json);
      else await this.foldTab(revision, of, json, assets ? { assets } : {});
    }
  }

  /**
   * Folds the changes up to `revision` into a document's, canvas's or HTML tab's record
   * (CHANGE-LOG-006): its content as `json`, and its history as `history` gives it; a canvas's
   * assets as `assets` names them in the asset store (CHANGE-ASSET-003), its asset records of an
   * earlier version then let go. Answers whether it folded, and the assets the record named
   * before.
   */
  async foldTab(
    revision: number,
    of: string,
    json: string,
    extra: { history?: HistoryEntry[]; assets?: CanvasAsset[] } = {},
  ): Promise<{ assets: CanvasAsset[] } | undefined> {
    this.#clearWarm();
    const now = Date.now();
    const folded = await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      let result: { assets: CanvasAsset[] } | undefined;
      const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        const record = req.result;
        if (!isBook(record) || revision > record.revision) return;
        if ((record.contents[of] ?? 0) >= revision) return;
        const get: IDBRequest<StoredDocument | undefined> = store.get(contentKey(this.id, of));
        get.onsuccess = () => {
          const file = get.result;
          if (!file?.book) return;
          result = { assets: file.assets ?? [] };
          store.put({
            ...file,
            content: json,
            ...(extra.history && { history: extra.history.slice(-200) }),
            ...(extra.assets && { assets: extra.assets }),
            updatedAt: now,
          });
          if (extra.assets) store.delete(canvasAssetRange(of));
          else keepPictures(store, this.id, json);
          record.contents[of] = revision;
          store.put(record);
          trim(store, record, now);
        };
      };
      return () => result;
    });
    if (folded) announce(of, now, { book: this.id, content: true });
    return folded;
  }

  /**
   * Folds the changes up to `revision` into the grids' record: their content as `json`, their
   * history entries, and a version of the content before when `keepVersion` says so, or, when
   * it is not given, when the last version is five minutes old or a change replaced the whole
   * workbook. Answers the versions kept, or undefined when the record was folded already.
   */
  async foldGrids(
    revision: number,
    json: string,
    keepVersion?: boolean,
  ): Promise<{ versions: SheetVersion[]; history: HistoryEntry[] } | undefined> {
    this.#clearWarm();
    return run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      let result: { versions: SheetVersion[]; history: HistoryEntry[] } | undefined;
      const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        const record = req.result;
        if (!isBook(record) || revision > record.revision) return;
        const from = record.contents.sheets ?? 0;
        if (from >= revision) return;
        const get: IDBRequest<StoredDocument | undefined> = store.get(sheetsId(this.id));
        const log: IDBRequest<LogRecord[]> = store.getAll(
          IDBKeyRange.bound(logKey(this.id, from + 1), logKey(this.id, revision)),
        );
        log.onsuccess = () => {
          const file = get.result;
          if (!file) return;
          const now = Date.now();
          const folded = log.result;
          const keep =
            keepVersion ??
            (now - (file.versions?.[0]?.at ?? -Infinity) >= VERSION_MS ||
              folded.some(({ change }) =>
                change.parts.some(
                  (p) => p.kind === 'sheets' && p.ops.some((op) => op.type === 'replaceWorkbook'),
                ),
              ));
          if (keep) keepSheetVersion(file, file.content, file.updatedAt, json);
          const entries = folded
            .toReversed()
            .flatMap((a) =>
              (a.history ?? []).flatMap((h) =>
                h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [],
              ),
            );
          const history = [...entries, ...(file.history ?? [])].slice(0, 100);
          store.put({ ...file, content: json, history, updatedAt: now });
          keepPictures(store, this.id, json);
          record.contents.sheets = revision;
          store.put(record);
          result = { versions: file.versions ?? [], history };
          trim(store, record, now);
        };
      };
      return () => result;
    });
  }

  async [Symbol.asyncDispose]() {
    this.#clearWarm();
    for (const follower of this.#follows) followers.get(this.id)?.delete(follower);
    this.#follows.clear();
    this.#unfollowUp?.();
    this.#unfollowUp = undefined;
    this.#sourced?.stop();
    this.#sourced = undefined;
    this.#up?.close();
  }

  /**
   * Brings the device's copy of the workbook to the upstream's (CHANGE-BACKEND-003): a
   * workbook the device lacks is written from the upstream's snapshot, one it has gets the
   * changes after its revision, and one the upstream lacks starts the upstream's log. Then
   * the upstream's changes are followed into the device's log.
   */
  async #pull(up: Upstream): Promise<void> {
    const peek = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      let count: IDBRequest<number> | undefined;
      book.onsuccess = () => {
        if (!book.result) count = store.count();
      };
      return () => ({ book: book.result, empty: count ? count.result === 0 : false });
    });
    const record = isBook(peek.book)
      ? peek.book
      : peek.book || peek.empty
        ? undefined
        : await loadCore().then(() => this.#record().catch(() => undefined));
    const after = record && (await up.changesAfter(record.revision));
    if (after) {
      await loadCore();
      await this.#take(up, after);
    } else {
      const snapshot = await up.snapshot();
      await loadCore();
      if (snapshot) await this.#write(up, snapshot);
      else if (!record || !(await up.seed(await this.#snapshot(up, record))))
        throw new Error('There is no such workbook.');
    }
    this.#unfollowUp ??= up.follow((accepted) => {
      void this.#take(up, accepted).catch(() => undefined);
    });
  }

  /** The device's workbook as a snapshot, to start the upstream's log from. */
  async #snapshot(up: Upstream, record: BookRecord): Promise<Snapshot> {
    const contents: Snapshot['contents'] = [];

    for (const of of engines(record.book)) {
      if (of === 'book') continue;
      const content = await this.content(of);
      if (!content) continue;
      const { revision, json, assets } = content;
      contents.push({ of, json, revision, ...(assets && { assets }) });
    }
    const from = Math.min(record.revision, ...contents.map((c) => c.revision));
    const changes = (await this.changesAfter(from)) ?? [];
    const named = collectSnapshotAssets(contents, changes);
    const have = named.length ? await up.assets.has(named) : new Set<string>();
    for (const asset of named)
      if (!have.has(asset)) {
        const bytes = await this.#localAsset(asset);
        if (bytes) await up.assets.put(asset, bytes);
      }
    return {
      revision: record.revision,
      book: record.book,
      bookRevision: record.revision,
      contents,
      changes,
    };
  }

  /** An asset's bytes as the device keeps them. */
  async #localAsset(asset: string): Promise<Uint8Array | undefined> {
    const record = await run('readonly', (tx) => {
      const req: IDBRequest<{ bytes: Blob } | undefined> = tx
        .objectStore(FILES)
        .get(pictureAssetId(this.id, asset));
      return () => req.result;
    });
    return record && new Uint8Array(await record.bytes.arrayBuffer());
  }

  /** The workbook's missing asset bytes come from `up` (`fetchMissingAssets`). */
  #fetchFrom(up: Upstream): void {
    if (this.#sourced?.up === up) return;
    this.#sourced?.stop();
    this.#sourced = { up, stop: setAssetSource(this.id, (asset) => up.assets.get(asset)) };
  }

  /**
   * Fetches the bytes of the assets `named` lists that the device lacks, in the background:
   * nothing waits for them. Content that names one fetches it first when it is opened
   * (`readCanvasAssets`, `loadPictureAssetIds`).
   */
  #fetchAssetIds(up: Upstream, named: readonly string[]): void {
    if (!named.length) return;
    this.#fetchFrom(up);
    void fetchMissingAssets(this.id, named).catch(() => undefined);
  }

  /** Replaces the device's copy of the workbook with the upstream's snapshot. */
  async #write(up: Upstream, snapshot: Snapshot): Promise<void> {
    this.#clearWarm();
    await loadCore();
    this.#fetchAssetIds(up, collectSnapshotAssets(snapshot.contents, snapshot.changes));
    // The book brought to the latest revision by the changes after its own.
    using latest = Book.from(snapshot.book);
    for (const { revision: at, change } of snapshot.changes)
      if (at > snapshot.bookRevision)
        for (const part of change.parts) if (part.kind === 'book') latest.apply(part.ops);
    const book = latest.value;
    const revision = Math.max(snapshot.revision, snapshot.changes.at(-1)?.revision ?? 0);
    const contents: Record<string, number> = { book: revision };
    for (const c of snapshot.contents) contents[c.of] = c.revision;
    const bookRecord: BookRecord = {
      id: bookKey(this.id),
      kind: 'book-model',
      revision,
      book,
      contents,
      recent: snapshot.changes.map((a) => a.change.id).slice(-RECENT),
      version: VERSION,
    };
    let notices: SaveNotice[] = [];
    const captured: { sheets?: StoredDocument } = {};
    await run(
      'readwrite',
      (tx) => {
        const store = tx.objectStore(FILES);
        const writeAll = () => {
          store.delete(logRange(this.id));
          store.put(bookRecord);
          const now = Date.now();
          for (const entry of snapshot.changes)
            store.put({
              ...entry,
              id: logKey(this.id, entry.revision),
              kind: 'log',
              at: now,
            } satisfies LogRecord);
          const created = new Map(snapshot.contents.map((c) => [c.of, c]));
          notices = syncRecords(store, book, [], created, true, captured);
        };
        const prevReq: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(
          bookKey(this.id),
        );
        prevReq.onsuccess = () => {
          const prev = prevReq.result;
          if (isBook(prev)) {
            for (const t of prev.book.tabs) store.delete(t.id);
            store.delete(sheetsId(this.id));
            writeAll();
          } else {
            readStoreRecords(store, isDocumentKey, (records) => {
              for (const r of workbookDocuments(records, this.id)) store.delete(r.id);
              store.delete(sheetsId(this.id));
              writeAll();
            });
          }
        };
        return () => undefined;
      },
      [FILES],
      { durability: 'relaxed' },
    );
    const warmContents = new Map<
      string,
      { revision: number; json: string; assets?: CanvasAsset[] }
    >();
    for (const c of snapshot.contents) {
      if (c.of === 'book' || c.of === 'sheets') continue;
      warmContents.set(c.of, {
        revision: c.revision,
        json: c.json,
        ...(c.assets && { assets: c.assets }),
      });
    }
    this.#setWarm({
      record: bookRecord,
      ...(captured.sheets && {
        sheets: { revision: contents.sheets ?? 0, record: captured.sheets },
      }),
      contents: warmContents,
      changes: snapshot.changes.toSorted((a, b) => a.revision - b.revision),
    });
    for (const { file, updatedAt, ...extra } of notices) announce(file, updatedAt, extra);
  }

  /**
   * Keeps changes the upstream accepted in the device's log, one write after another, and
   * tells this page's copies and the device's other pages; `from`, the session whose commit
   * they answer, is not told. A gap is filled from the upstream first.
   */
  #take(up: Upstream, entries: readonly Accepted[], from?: object): Promise<void> {
    const taking = this.#taking.then(async () => {
      if (!(await this.#keep(up, entries, from))) {
        const revision = (await this.#record()).revision;
        const after = await up.changesAfter(revision);
        if (after) await this.#keep(up, after, from);
      }
    });
    this.#taking = taking.catch(() => undefined);
    return taking;
  }

  /** Writes the upstream's changes after the device's revision; false when they do not follow
   * on from it. */
  async #keep(up: Upstream, entries: readonly Accepted[], from?: object): Promise<boolean> {
    this.#clearWarm();
    this.#fetchAssetIds(up, collectAcceptedAssets(entries));
    let notices: SaveNotice[] = [];
    let kept: Accepted[] = [];
    let follows = true;
    await run(
      'readwrite',
      (tx) => {
        const store = tx.objectStore(FILES);
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record)) return;
          const fresh = entries
            .filter((a) => a.revision > record.revision)
            .toSorted((a, b) => a.revision - b.revision);
          if (!fresh.length) return;
          if (fresh.some((a, i) => a.revision !== record.revision + 1 + i)) {
            follows = false;
            return;
          }
          const oldTabIds = record.book.tabs.map((t) => t.id);
          const { created, structure, value } = writeEntries(store, this.id, record, fresh);
          kept = fresh;
          if (structure || created.size)
            readTabRecords(store, [...oldTabIds, ...value.tabs.map((t) => t.id)], (records) => {
              notices = syncRecords(store, value, records, created);
            });
        };
        return () => undefined;
      },
      [FILES],
      { durability: 'relaxed' },
    );
    if (kept.length) {
      const message: LogMessage = { book: this.id, accepted: kept };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      listen().postMessage(message);
      tell(this.id, kept, from);
      for (const { file, updatedAt, ...extra } of notices) announce(file, updatedAt, extra);
    }
    return follows;
  }

  /** A commit the upstream answers: what it accepts, and the others' it was behind, are kept
   * in the device's log (CHANGE-BACKEND-003). */
  async #commitUp(
    up: Upstream,
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[],
  ): Promise<CommitResult> {
    const named = collectCommitAssets(changes, notes);
    if (named.length) {
      const have = await up.assets.has(named);
      for (const asset of named)
        if (!have.has(asset)) {
          const bytes = await this.#localAsset(asset);
          if (bytes) await up.assets.put(asset, bytes);
        }
    }
    const result = await up.commit(revision, changes, notes);
    if ('accepted' in result) {
      const sent = result.changes ?? changes;
      const entries = sent.map((change, i): Accepted => {
        const made = notes[i]?.created;
        const history = notes[i]?.history;
        return {
          revision: result.accepted + i,
          change,
          ...(made?.length && { created: made }),
          ...(history?.length && { history }),
        };
      });
      await this.#take(up, entries, this);
    } else if ('behind' in result) await this.#take(up, result.behind);
    return result;
  }
}

/** Keeps an asset's bytes on the device. */
/** The canvas assets operations add, by their bytes' asset (CHANGE-ASSET-003). */
export function addedAssets(ops: readonly CanvasOp[]): CanvasAsset[] {
  const added: CanvasAsset[] = [];
  for (const op of ops) {
    const named = (op as { bytes?: { asset?: unknown } }).bytes?.asset;
    if (typeof named !== 'string') continue;
    const id =
      op.type === 'addAsset'
        ? op.id
        : op.type === 'refreshLink'
          ? (op.cached as { asset?: unknown } | undefined)?.asset
          : undefined;
    if (typeof id === 'string') added.push({ id, asset: named });
  }
  return added;
}

/** The canvas operations of changes for one tab. */
const canvasOps = (changes: readonly Change[], tab: string) =>
  changes.flatMap((c) =>
    c.parts.flatMap((p) => (p.kind === 'canvas' && p.tab === tab ? p.ops : [])),
  );

/** A book of one tab, for applying a change's part for that tab alone. */
const scratchBook = (book: string, tab: string) =>
  Book.from({
    id: book,
    name: 'Book',
    timezone: 'UTC',
    tabs: [{ id: tab, kind: 'document', name: 'Tab' }],
  });

/** A holder's engine that is not open. */
const none = () => undefined;

/**
 * A document's, canvas's or HTML tab's record as the log has it: its content folded at a
 * revision, with the changes after it applied (CHANGE-LOG-006, CHANGE-LOG-013). For readers
 * other than an open copy: exporting, copying, a link's source, a library.
 */
export async function latestTab(file: StoredDocument): Promise<StoredDocument> {
  const { book, id } = file;
  const read = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const tab: IDBRequest<StoredDocument | undefined> = store.get(id);
    const kept: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(book));
    let log: IDBRequest<LogRecord[]> | undefined;
    kept.onsuccess = () => {
      if (isBook(kept.result)) log = store.getAll(logAfter(book, kept.result.contents[id] ?? 0));
    };
    return () => ({ tab: tab.result, log: log?.result ?? [] });
  });
  const current = read.tab?.book ? read.tab : file;
  const changes = read.log
    .filter((a) => a.change.parts.some((p) => partOf(p) === id))
    .map((a) => a.change);
  if (!changes.length) return current;
  await loadPictureAssetIds(book, [
    ...namedAssets(current.content),
    ...collectChangeAssets(changes),
  ]);
  const only = { only: (engine: string) => engine === id, accepted: true };
  if (canvasKind(current.kind)) {
    using canvas = Canvas.fromJson(current.content, await readCanvasAssets(current));
    const holder = {
      book: scratchBook(book, id),
      document: none,
      sheets: none,
      canvas: (tab: string) =>
        tab === id
          ? {
              apply: (ops: CanvasOp[], context: Parameters<Canvas['apply']>[1]) =>
                canvas.apply(ops, context),
            }
          : undefined,
    };
    try {
      for (const change of changes) applyChange(change, holder, only);
    } finally {
      holder.book.free();
    }
    const assets = [...(current.assets ?? []), ...addedAssets(canvasOps(changes, id))];
    return { ...current, content: canvas.toJson({ assetData: false }), assets };
  }
  using doc = Document.fromJson(current.content);
  const holder = {
    book: scratchBook(book, id),
    document: (tab: string) => (tab === id ? doc : undefined),
    sheets: none,
    canvas: none,
  };
  try {
    for (const change of changes) applyChange(change, holder, only);
  } finally {
    holder.book.free();
  }
  return { ...current, content: doc.toJson() };
}

/**
 * The grids' record as the log has them: the content folded at a revision, with the changes
 * after it applied (CHANGE-LOG-006). For readers of the grids other than an open copy.
 */
export async function latestGrids(file: StoredDocument): Promise<StoredDocument> {
  const book = file.book;
  const read = await run('readonly', (tx) => {
    const store = tx.objectStore(FILES);
    const grids: IDBRequest<StoredDocument | undefined> = store.get(sheetsId(book));
    const kept: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(book));
    let log: IDBRequest<LogRecord[]> | undefined;
    kept.onsuccess = () => {
      if (isBook(kept.result)) log = store.getAll(logAfter(book, kept.result.contents.sheets ?? 0));
    };
    return () => ({ grids: grids.result, log: log?.result ?? [] });
  });
  const current = read.grids ?? file;
  if (!read.log.some((a) => a.change.parts.some((p) => p.kind === 'sheets'))) return current;
  await loadPictureAssetIds(book, collectAcceptedAssets(read.log));
  using grids = Workbook.fromJson(current.content);
  applySheets(grids, read.log);
  const history = [
    ...read.log
      .toReversed()
      .flatMap((a) =>
        (a.history ?? []).flatMap((h) => (h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [])),
      ),
    ...(current.history ?? []),
  ].slice(0, 100);
  return { ...current, content: grids.toJson(), history };
}

export class LocalBackend implements Backend {
  async workbooks(): Promise<WorkbookSummary[]> {
    const files = await listFiles();
    const books = new Map<string, WorkbookSummary>();
    for (const file of files) {
      const was = books.get(file.book);
      books.set(file.book, {
        id: file.book,
        name: file.bookName,
        revision: 0,
        createdAt: Math.min(was?.createdAt ?? Infinity, file.createdAt),
        updatedAt: Math.max(was?.updatedAt ?? 0, file.updatedAt),
      });
    }
    return [...books.values()];
  }

  async create(book: BookValue, contents: Content[]): Promise<WorkbookSummary> {
    using checked = Book.from(book);
    const value = checked.value;
    const created = new Map(contents.map((c) => [c.of, c]));
    await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      syncRecords(store, value, [], created);
      store.put({
        id: bookKey(value.id),
        kind: 'book-model',
        revision: 0,
        book: value,
        contents: {},
        version: VERSION,
      } satisfies BookRecord);
      return () => undefined;
    });
    const at = Date.now();
    announce(value.tabs[0]?.id ?? value.id, at, { book: value.id });
    return { id: value.id, name: value.name, revision: 0, createdAt: at, updatedAt: at };
  }

  async delete(id: string): Promise<void> {
    await deleteWorkbook(id);
  }

  session(id: string): WorkbookSession {
    return new LocalSession(id);
  }
}

/** The book record of a new workbook, worked out from its records (CHANGE-LOG-001). */
export function newBookRecord(book: string, records: FileRecord[]): BookRecord {
  using checked = checkedBook(bookOf(book, records));
  return {
    id: bookKey(book),
    kind: 'book-model',
    revision: 0,
    book: checked.value,
    contents: {},
    version: VERSION,
  };
}

/** The tab records of a workbook written again as its book has them: after a closing page's
 * write of a record as it last knew it (`checkpointSave`). */
export async function resyncRecords(book: string): Promise<void> {
  invalidateWarm(book);
  let notices: SaveNotice[] = [];
  await run('readwrite', (tx) => {
    const store = tx.objectStore(FILES);
    const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(book));
    req.onsuccess = () => {
      const kept = req.result;
      if (!kept) return;
      readStoreRecords(store, isDocumentKey, (records) => {
        if (isBook(kept)) notices = syncRecords(store, kept.book, records, new Map(), false);
        else
          for (const r of workbookDocuments(records, book)) {
            store.delete(r.id);
            notices.push({ file: r.id, book, updatedAt: Date.now(), deleted: true });
          }
      });
    };
    return () => undefined;
  });
  for (const { file, updatedAt, ...extra } of notices) announce(file, updatedAt, extra);
}

/** Every log record of a workbook, and its book record: what deleting it deletes too. */
export function deleteLog(store: IDBObjectStore, book: string): void {
  invalidateWarm(book);
  store.delete(logRange(book));
  store.put({ id: bookKey(book), kind: 'book-model', deleted: true } satisfies DeletedBook);
}
