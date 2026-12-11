// The local backend (IndexedDB v2, spec/changes "The log", decision 0038):
// - `workbooks`: lightweight BookRecord + timestamps (zero content/versions)
// - `tabs`: lightweight tab metadata indexed by `book` (zero content/versions)
// - `checkpoints`: per-engine binary checkpoint manifests (or JSON fallback before first binary fold)
// - `chunks`: per-owner dirty binary chunks (`s:sheet:b:N`, `d:g:N`, `c:f:id`, `p:s:id`)
// - `logs`: accepted change-log records
// - `versions`: historical snapshots separated completely from active saves
// - `assets`: binary content-addressed assets indexed by `book`

import {
  load,
  Document,
  namedAssets,
  unpackCheckpoint,
  type CheckpointDelta,
} from '@usual-office/core';
import type {
  Accepted,
  BackendAssets,
  CanvasAsset,
  CommitNote,
  CommitResult,
  Content,
  WorkbookSession,
} from '@usual-office/core/backend';
import {
  applyChange,
  Book,
  partOf,
  type BookValue,
  type Change,
  type SlidesEngine,
  type Tab,
} from '@usual-office/core/book';
import { Canvas, type Op as CanvasOp } from '@usual-office/core/canvas';
import { Access, type Op as SheetOp, Sheets } from '@usual-office/core/sheets';
import {
  type Context as SlidesContext,
  Deck,
  type Op as SlidesOp,
} from '@usual-office/core/slides';

import { workbookAssets } from './assets.ts';
import {
  awaitPluginsReady,
  plugins,
  type Snapshot,
  type SnapshotContent,
  type Upstream,
} from '../plugins.ts';
import {
  announce,
  assetTabKind,
  bookKind,
  fetchMissingAssets,
  keepPictureAssetIds,
  loadPictureAssetIds,
  markPictureStored,
  newRecord,
  pictureAssetId,
  pictureStored,
  readCanvasAssets,
  setAssetSource,
  sheetsId,
  storeAsset,
  tabToFileRecord,
  toTabRecord,
  type FileRecord,
  type HistoryEntry,
  type PictureAssetRecord,
  type SaveNotice,
  type SheetVersion,
  type StoredDocument,
  type TabRecord,
} from '../storage.ts';
import {
  ASSETS,
  bookKey,
  BY_BOOK,
  BY_OWNER,
  CHECKPOINTS,
  chunkKey,
  CHUNKS,
  deleteByIndex,
  LOGS,
  logKey,
  logRange,
  run,
  TABS,
  VERSIONS,
  WORKBOOKS,
} from './db.ts';

/** Engine identifier stored on each checkpoint record. */
export type CheckpointEngine = 'document' | 'sheets' | 'canvas' | 'slides';

/** `workbooks` record: the book model, log/content revisions, and timestamps (no content/versions). */
export type BookRecord = {
  id: string;
  kind: 'book-model';
  revision: number;
  book: BookValue;
  /** The revision each engine's content is at (`book`, `sheets` or a tab's ID); 0 if absent. */
  contents: Record<string, number>;
  /** The IDs of the latest changes accepted, oldest first (CHANGE-LOG-010). */
  recent?: string[];
  /** 2 once documents, canvas and HTML tabs are kept by the log too. */
  version?: number;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt: number;
};

/** Tombstone kept in `workbooks` for a deleted workbook. */
export type DeletedBook = { id: string; kind: 'book-model'; deleted: true };

/** `logs` record: one accepted change. */
export type LogRecord = Accepted & { id: string; book: string; kind: 'log'; at: number };

/** `checkpoints` record: active manifest (binary) or JSON fallback before first binary fold. */
export type CheckpointRecord = {
  id: string;
  book: string;
  engine: CheckpointEngine;
  revision: number;
  manifest?: Uint8Array<ArrayBuffer>;
  json?: string;
  assets?: CanvasAsset[];
  assetIds?: string[];
  history?: HistoryEntry[];
  updatedAt: number;
};

/** `chunks` record: one binary chunk belonging to a checkpoint owner. */
export type ChunkRecord = {
  id: string;
  owner: string;
  book: string;
  key: string;
  data: Uint8Array<ArrayBuffer>;
};

/** `versions` record: one historical version snapshot, completely separate from active saves. */
export type VersionRecord = {
  id: string;
  owner: string;
  book: string;
  at: number;
  content: string;
  assets?: CanvasAsset[];
};

/** Hydrated checkpoint payload returned by `LocalSession.checkpoint()`. */
export type StoredCheckpoint = {
  id: string;
  book: string;
  engine: CheckpointEngine;
  revision: number;
  manifest?: Uint8Array<ArrayBuffer>;
  chunks?: Map<string, Uint8Array<ArrayBuffer>>;
  json?: string;
  assets?: CanvasAsset[];
  assetIds?: string[];
  history: HistoryEntry[];
  versions?: SheetVersion[];
  updatedAt: number;
};

const VERSION = 2;

const logAfter = (book: string, revision: number) =>
  IDBKeyRange.bound(logKey(book, revision + 1), `${book}/log/\uffff`);
/** Changes are kept this long after every engine has folded them, for pages asleep. */
const KEEP_MS = 10 * 60_000;
/** How many accepted change IDs the book record keeps. */
const RECENT = 1000;
/** A grids or slides version is kept at most this often while editing. */
export const VERSION_MS = 300_000;
/** Version retention budget (50 versions or 20 MiB per owner). */
const MAX_VERSIONS = 50;
const VERSION_BUDGET = 20 * 1024 * 1024;
const SINGLE_VERSION_LIMIT = 120 * 1024 * 1024;

const ASSET_ID = /^[0-9a-f]{64}$/;

export function engineForKind(kind: Tab['kind'] | FileRecord['kind']): CheckpointEngine {
  if (kind === 'sheet' || kind === 'sheets') return 'sheets';
  if (kind === 'canvas' || kind === 'html') return 'canvas';
  if (kind === 'slides') return 'slides';
  return 'document';
}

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
  content: { json?: string; assets?: CanvasAsset[] },
  out: Set<string>,
): void {
  if (content.json) addJsonAssets(content.json, out);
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

/** Asset IDs named by changes without double-escaping large JSON. */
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
  contents: readonly { json?: string; assets?: CanvasAsset[] }[],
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

type WarmSnapshot = {
  record: BookRecord;
  checkpoints: Map<string, StoredCheckpoint>;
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

function kindOf(record: Pick<FileRecord, 'kind' | 'sheet'>): Tab['kind'] {
  return bookKind(record);
}

/** The book model of a set of tab records. */
export function bookOf(book: string, records: FileRecord[]): BookValue {
  const tabs = records
    .filter((r) => r.book === book && r.kind !== 'sheets')
    .toSorted((a, b) => a.tab - b.tab);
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

/** The book model of a book value, its groups left out if they break a rule. */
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

/** The checkpoint owner key for an engine (`sheets` -> `<book>/sheets`, tab -> `<tabId>`). */
export const contentKey = (book: string, of: string) => (of === 'sheets' ? sheetsId(book) : of);

export const isBook = (record: BookRecord | DeletedBook | undefined): record is BookRecord =>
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

function toSheetVersions(records: readonly VersionRecord[]): SheetVersion[] {
  return records
    .toSorted((a, b) => b.at - a.at)
    .map(({ id, at, content, assets }) => ({ id, at, content, ...(assets?.length && { assets }) }));
}

/**
 * Adds a version record to `VERSIONS` (separated from active saves) and prunes older versions
 * exceeding 50 items or 20 MiB. Calls `onDone` with the updated newest-first version list.
 */
export function saveVersionInTx(
  versionsStore: IDBObjectStore,
  owner: string,
  book: string,
  content: string,
  at: number,
  assets: CanvasAsset[] | undefined,
  onDone?: (result: { kept: boolean; versions: SheetVersion[] }) => void,
): void {
  const req: IDBRequest<VersionRecord[]> = versionsStore
    .index(BY_OWNER)
    .getAll(IDBKeyRange.only(owner));
  req.onsuccess = () => {
    const existing = req.result.toSorted((a, b) => b.at - a.at);
    if (existing[0]?.content === content) {
      onDone?.({ kept: false, versions: toSheetVersions(existing) });
      return;
    }
    const size = new Blob([content]).size;
    if (size > SINGLE_VERSION_LIMIT) {
      onDone?.({ kept: false, versions: toSheetVersions(existing) });
      return;
    }
    const added: VersionRecord = {
      id: crypto.randomUUID(),
      owner,
      book,
      at,
      content,
      ...(assets?.length && { assets }),
    };
    const kept: VersionRecord[] = [added];
    let bytes = size;
    const toDelete: string[] = [];
    for (const prev of existing) {
      bytes += new Blob([prev.content]).size;
      if (kept.length >= MAX_VERSIONS || bytes > VERSION_BUDGET) {
        toDelete.push(prev.id);
      } else {
        kept.push(prev);
      }
    }
    versionsStore.put(added);
    for (const id of toDelete) versionsStore.delete(id);
    onDone?.({ kept: true, versions: toSheetVersions(kept) });
  };
}

type ContentLike = (Content | SnapshotContent) & { revision?: number };

/** Writes a `Content` (binary checkpoint delta/packed blob or JSON fallback) to IDB v2 stores. */
function writeContentCheckpoint(
  checkpointsStore: IDBObjectStore,
  chunksStore: IDBObjectStore,
  owner: string,
  bookId: string,
  engine: CheckpointEngine,
  revision: number,
  content: ContentLike,
  now: number,
): StoredCheckpoint {
  const rev = content.revision ?? revision;
  const binary = content.checkpoint ?? ('packed' in content ? content.packed : undefined);
  deleteByIndex(chunksStore, BY_OWNER, owner);
  if (binary !== undefined) {
    const delta: CheckpointDelta = binary instanceof Uint8Array ? unpackCheckpoint(binary) : binary;
    const cp: CheckpointRecord = {
      id: owner,
      book: bookId,
      engine,
      revision: rev,
      manifest: delta.manifest,
      ...(content.assets && { assets: content.assets }),
      updatedAt: now,
    };
    checkpointsStore.put(cp);
    const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
    for (const [key, data] of delta.dirty) {
      chunkMap.set(key, data);
      chunksStore.put({
        id: chunkKey(owner, key),
        owner,
        book: bookId,
        key,
        data,
      } satisfies ChunkRecord);
    }
    return { ...cp, chunks: chunkMap, history: [] };
  }
  const cp: CheckpointRecord = {
    id: owner,
    book: bookId,
    engine,
    revision: rev,
    json: content.json ?? '',
    ...(content.assets && { assets: content.assets }),
    updatedAt: now,
  };
  checkpointsStore.put(cp);
  return { ...cp, history: [] };
}

/**
 * Syncs `TABS`, `CHECKPOINTS`, `CHUNKS`, and `VERSIONS` with the book value after a structural
 * change or snapshot write. Only writes lightweight metadata to `TABS`; created tab contents go to
 * `CHECKPOINTS` (+ `CHUNKS` when binary checkpoints are provided).
 */
function syncRecords(
  tx: IDBTransaction,
  value: BookValue,
  existingTabs: TabRecord[],
  created: ReadonlyMap<string, ContentLike>,
  revision: number,
  create = true,
): { notices: SaveNotice[]; createdCheckpoints: Map<string, StoredCheckpoint> } {
  const tabsStore = tx.objectStore(TABS);
  const checkpointsStore = tx.objectStore(CHECKPOINTS);
  const chunksStore = tx.objectStore(CHUNKS);
  const versionsStore = tx.objectStore(VERSIONS);
  const notices: SaveNotice[] = [];
  const createdCheckpoints = new Map<string, StoredCheckpoint>();
  const now = Date.now();
  const byId = new Map(existingTabs.map((r) => [r.id, r]));
  const createdAt = existingTabs.length
    ? Math.min(now, ...existingTabs.map((r) => r.createdAt))
    : now;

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
      const record: TabRecord = toTabRecord({
        ...newRecord(value.id, value.name, t.name, ''),
        ...fields,
        id: t.id,
        createdAt,
        ...(t.kind === 'sheet' && { kind: 'sheet' as const, sheet: t.sheet }),
        ...(assetTabKind(t.kind) && { kind: t.kind }),
        ...(t.hidden && { hidden: true }),
      });
      tabsStore.put(record);
      if (t.kind !== 'sheet' && content !== undefined) {
        const engine = engineForKind(t.kind);
        const stored = writeContentCheckpoint(
          checkpointsStore,
          chunksStore,
          t.id,
          value.id,
          engine,
          revision,
          content,
          now,
        );
        createdCheckpoints.set(t.id, stored);
      }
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
    const record: TabRecord = { ...was, ...fields, hidden: !!t.hidden, updatedAt: now };
    if (!t.hidden) delete record.hidden;
    if (t.sheet) record.sheet = t.sheet;
    tabsStore.put(record);
    notices.push({ file: record.id, book: value.id, updatedAt: now, ...fields });
  }
  for (const removed of byId.values()) {
    tabsStore.delete(removed.id);
    checkpointsStore.delete(removed.id);
    deleteByIndex(chunksStore, BY_OWNER, removed.id);
    deleteByIndex(versionsStore, BY_OWNER, removed.id);
    notices.push({ file: removed.id, book: value.id, updatedAt: now, deleted: true });
  }
  const grids = created.get('sheets');
  const sId = sheetsId(value.id);
  if (grids !== undefined) {
    const stored = writeContentCheckpoint(
      checkpointsStore,
      chunksStore,
      sId,
      value.id,
      'sheets',
      revision,
      grids,
      now,
    );
    createdCheckpoints.set('sheets', stored);
  } else if (!value.tabs.some((t) => t.kind === 'sheet')) {
    checkpointsStore.delete(sId);
    deleteByIndex(chunksStore, BY_OWNER, sId);
    deleteByIndex(versionsStore, BY_OWNER, sId);
  }
  return { notices, createdCheckpoints };
}

/**
 * Writes accepted changes into `LOGS`, updates `WORKBOOKS`, and keeps any newly referenced
 * picture/canvas asset bytes in `ASSETS`.
 */
function writeEntries(
  tx: IDBTransaction,
  id: string,
  record: BookRecord,
  entries: readonly Accepted[],
): { created: Map<string, Content>; structure: boolean; value: BookValue } {
  const now = Date.now();
  const logsStore = tx.objectStore(LOGS);
  const workbooksStore = tx.objectStore(WORKBOOKS);
  const assetsStore = tx.objectStore(ASSETS);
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
    logsStore.put({
      ...entry,
      id: logKey(id, entry.revision),
      book: id,
      kind: 'log',
      at: now,
    } satisfies LogRecord);
  }
  keepPictureAssetIds(assetsStore, id, collectAcceptedAssets(entries));
  const latest = entries.at(-1)?.revision ?? record.revision;
  record.revision = latest;
  record.book = book.value;
  record.contents.book = latest;
  record.updatedAt = now;
  record.recent = [...(record.recent ?? []), ...entries.map((e) => e.change.id)].slice(-RECENT);
  workbooksStore.put(record);
  return { created, structure, value: book.value };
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
 * Lets go of the oldest changes every engine's content has folded, kept a while for pages asleep
 * (CHANGE-LOG-006), inside the caller's transaction.
 */
function trim(
  logsStore: IDBObjectStore,
  workbooksStore: IDBObjectStore,
  record: BookRecord,
  now: number,
) {
  const book = record.book.id;
  const kept = engines(record.book);
  const at = (engine: string) => record.contents[engine] ?? 0;
  const req: IDBRequest<LogRecord[]> = logsStore.getAll(logRange(book), TRIM);
  req.onsuccess = () => {
    let upTo = 0;
    for (const entry of req.result) {
      const folded =
        at('book') >= entry.revision &&
        entry.change.parts.every((p) => !kept.has(partOf(p)) || at(partOf(p)) >= entry.revision);
      if (!folded || now - entry.at <= KEEP_MS) break;
      logsStore.delete(entry.id);
      upTo = entry.revision;
    }
    if (!upTo) return;
    for (const engine of kept) record.contents[engine] = Math.max(at(engine), upTo);
    workbooksStore.put(record);
  };
}

/** Applies the sheets parts of accepted changes to grids, as their authors did. */
export function applySheets(grids: Sheets, changes: readonly Accepted[]): void {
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

function loadEngine(engine: CheckpointRecord['engine']): Promise<void> {
  switch (engine) {
    case 'document':
      return load({ engines: ['docs'] });
    case 'sheets':
      return load({ engines: ['sheets'] });
    case 'canvas':
      return load({ engines: ['canvas'] });
    case 'slides':
      return load({ engines: ['slides'] });
  }
}

/** Materializes a `StoredCheckpoint` (binary or JSON) into a JSON string for export/upstream. */
export async function checkpointToJson(cp: StoredCheckpoint): Promise<string> {
  if (cp.json !== undefined) return cp.json;
  if (!cp.manifest) return '';
  await loadEngine(cp.engine);
  const chunks = cp.chunks ?? new Map<string, Uint8Array<ArrayBuffer>>();
  if (cp.engine === 'document') {
    if (cp.assetIds?.length) await loadPictureAssetIds(cp.book, cp.assetIds);
    using doc = Document.fromCheckpoint(cp.manifest, chunks, { assets: workbookAssets(cp.book) });
    return doc.toJson();
  }
  if (cp.engine === 'sheets') {
    if (cp.assetIds?.length) await loadPictureAssetIds(cp.book, cp.assetIds);
    using wb = Sheets.fromCheckpoint(cp.manifest, chunks, { assets: workbookAssets(cp.book) });
    return wb.toJson();
  }
  if (cp.engine === 'slides') {
    if (cp.assets?.length)
      await loadPictureAssetIds(
        cp.book,
        cp.assets.map((a) => a.asset),
      );
    using deck = Deck.fromCheckpoint(cp.manifest, chunks, { assets: workbookAssets(cp.book) });
    return deck.toJson({ assetData: false });
  }
  using canvas = Canvas.fromCheckpoint(cp.manifest, chunks, { assets: workbookAssets(cp.book) });
  return canvas.toJson({ assetData: false });
}

export class LocalSession implements WorkbookSession {
  readonly id: string;
  readonly assets: BackendAssets;
  #follows = new Set<Follower>();
  /** The log this workbook follows, if a plugin gives one (CHANGE-BACKEND-003). */
  #up: Upstream | undefined;
  #unfollowUp: (() => void) | undefined;
  /** The upstream the workbook's missing asset bytes are fetched from, and its undoing. */
  #sourced: { up: Upstream; stop: () => void } | undefined;
  /** Writes of the upstream's changes, one after another. */
  #taking: Promise<unknown> = Promise.resolve();
  /** Background upstream pull promise when opening a cached local workbook. */
  #pulling: Promise<void> | undefined;
  /** Short-lived in-memory snapshot cache populated by `#write` to avoid reading back IDB. */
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
        const asset = workbookAssets(book).put(bytes);
        await up()?.assets.put(asset, bytes);
        if (pictureStored(book, asset)) return asset;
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
        return asset;
      },
      async get(asset) {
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
        if (record) return new Uint8Array(await record.bytes.arrayBuffer());
        const bytes = await up()?.assets.get(asset);
        if (bytes) await storeAsset(book, asset, bytes);
        return bytes;
      },
      async has(ids) {
        const records = await run(
          'readonly',
          (tx) => {
            const req: IDBRequest<IDBValidKey[]> = tx
              .objectStore(ASSETS)
              .index(BY_BOOK)
              .getAllKeys(IDBKeyRange.only(book));
            return () => req.result.map(String);
          },
          [ASSETS],
        );
        const prefix = pictureAssetId(book, '').length;
        const have = new Set(records.map((k) => k.slice(prefix)));
        return new Set(ids.filter((asset) => have.has(asset)));
      },
    };
  }

  /** Reads `WORKBOOKS` record in a single `readonly` transaction (zero full-DB scans). */
  async #record(): Promise<BookRecord> {
    const kept = await run(
      'readonly',
      (tx) => {
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        return () => req.result;
      },
      [WORKBOOKS],
    );
    if (!isBook(kept)) throw new Error('There is no such workbook.');
    return kept;
  }

  async open() {
    this.#up ??= plugins().upstream?.(this.id);
    if (!this.#up && plugins().ready) {
      await awaitPluginsReady();
      this.#up ??= plugins().upstream?.(this.id);
    }
    if (this.#up) {
      this.#fetchFrom(this.#up);
      const localRecord = await run(
        'readonly',
        (tx) => {
          const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
            .objectStore(WORKBOOKS)
            .get(bookKey(this.id));
          return () => req.result;
        },
        [WORKBOOKS],
      );
      if (isBook(localRecord)) {
        // Local cached copy exists: open/render immediately and sync upstream in background.
        const up = this.#up;
        this.#pulling = this.#pull(up, localRecord).catch(() => undefined);
      } else {
        await this.#pull(this.#up, localRecord);
      }
    }
    await load({ engines: ['book'] });
    if (this.#warm) {
      const { record } = this.#warm;
      return {
        revision: record.revision,
        book: record.book,
        bookRevision: record.contents.book ?? record.revision,
        changes: [],
      };
    }
    // Single readonly transaction reads the book record + trailing log entries (no full-DB scans).
    const read = await run(
      'readonly',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const logs = tx.objectStore(LOGS);
        let bookRecord: BookRecord | undefined;
        let logReq: IDBRequest<LogRecord[]> | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const kept = req.result;
          if (!isBook(kept)) return;
          bookRecord = kept;
          const bookRev = kept.contents.book ?? 0;
          if (bookRev < kept.revision) {
            logReq = logs.getAll(logAfter(this.id, bookRev));
          }
        };
        return () => ({ record: bookRecord, after: logReq?.result });
      },
      [WORKBOOKS, LOGS],
    );
    const record = read.record;
    if (!record) throw new Error('There is no such workbook.');
    const bookRevision = record.contents.book ?? 0;
    let changes: Accepted[];
    if (bookRevision >= record.revision) {
      changes = [];
    } else if (read.after && read.after[0]?.revision === bookRevision + 1) {
      changes = read.after.map(entryOf);
    } else {
      const fromUp = await this.#up?.changesAfter(bookRevision);
      if (!fromUp) throw new Error('The workbook’s book is behind its log.');
      changes = fromUp;
    }
    const revision = changes.at(-1)?.revision ?? record.revision;
    return {
      revision: Math.max(revision, record.revision),
      book: record.book,
      bookRevision,
      changes,
    };
  }

  /**
   * Reads a tab's or grids' checkpoint (binary manifest + chunks, or JSON fallback) and revision
   * in a single `readonly` transaction. Optionally includes version history from `VERSIONS`.
   */
  async checkpoint(
    of: string,
    { versions = false }: { versions?: boolean } = {},
  ): Promise<StoredCheckpoint | undefined> {
    const warm = this.#warm?.checkpoints.get(of);
    if (warm) {
      this.#warm?.checkpoints.delete(of);
      if (this.#warm && this.#warm.checkpoints.size === 0 && !this.#warm.changes.length) {
        this.#clearWarm();
      }
      return versions ? { ...warm, versions: warm.versions ?? [] } : warm;
    }
    const owner = contentKey(this.id, of);
    const stores = versions
      ? [WORKBOOKS, CHECKPOINTS, CHUNKS, VERSIONS]
      : [WORKBOOKS, CHECKPOINTS, CHUNKS];
    const read = await run(
      'readonly',
      (tx) => {
        const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        const cpReq: IDBRequest<CheckpointRecord | undefined> = tx
          .objectStore(CHECKPOINTS)
          .get(owner);
        const chunksReq: IDBRequest<ChunkRecord[]> = tx
          .objectStore(CHUNKS)
          .index(BY_OWNER)
          .getAll(IDBKeyRange.only(owner));
        const versionsReq: IDBRequest<VersionRecord[]> | undefined = versions
          ? tx.objectStore(VERSIONS).index(BY_OWNER).getAll(IDBKeyRange.only(owner))
          : undefined;
        return () => ({
          book: bookReq.result,
          cp: cpReq.result,
          chunks: chunksReq.result,
          versions: versionsReq?.result,
        });
      },
      stores,
    );
    if (!read.cp) return undefined;
    const revision = isBook(read.book) ? (read.book.contents[of] ?? read.cp.revision) : 0;
    const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
    for (const c of read.chunks) chunkMap.set(c.key, c.data);
    return {
      id: read.cp.id,
      book: read.cp.book,
      engine: read.cp.engine,
      revision,
      ...(read.cp.manifest && { manifest: read.cp.manifest, chunks: chunkMap }),
      ...(read.cp.json !== undefined && { json: read.cp.json }),
      ...(read.cp.assets && { assets: read.cp.assets }),
      ...(read.cp.assetIds && { assetIds: read.cp.assetIds }),
      history: read.cp.history ?? [],
      ...(versions && { versions: toSheetVersions(read.versions ?? []) }),
      updatedAt: read.cp.updatedAt,
    };
  }

  /** Whether this workbook session follows a hosted upstream (Cloudflare DO / sync server). */
  get hasUpstream(): boolean {
    return this.#up !== undefined;
  }

  /** `WorkbookSession.content`: materializes JSON when needed and preserves binary checkpoint deltas. */
  async content(of: string) {
    const cp = await this.checkpoint(of);
    if (!cp) return undefined;
    const json = await checkpointToJson(cp);
    if (cp.engine === 'document' || cp.engine === 'sheets') {
      await loadPictureAssetIds(this.id, cp.assetIds ?? namedAssets(json));
    }
    const checkpoint: CheckpointDelta | undefined = cp.manifest
      ? {
          manifest: cp.manifest,
          dirty: cp.chunks ?? new Map<string, Uint8Array<ArrayBuffer>>(),
          deleted: [],
        }
      : undefined;
    return {
      revision: cp.revision,
      json,
      ...(checkpoint && { checkpoint }),
      ...(cp.assets && { assets: cp.assets }),
      history: cp.history,
    };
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
          const workbooks = tx.objectStore(WORKBOOKS);
          const logs = tx.objectStore(LOGS);
          let answer: CommitResult | undefined;
          const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
            bookKey(this.id),
          );
          req.onsuccess = () => {
            const record = req.result;
            if (!isBook(record)) return fail(new Error('Open the workbook before changing it.'));
            if (record.revision !== revision) {
              const after: IDBRequest<LogRecord[]> = logs.getAll(logAfter(this.id, revision));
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
              const { created, structure, value } = writeEntries(tx, this.id, record, entries);
              accepted = entries;
              if (structure || created.size) {
                const tabsReq: IDBRequest<TabRecord[]> = tx
                  .objectStore(TABS)
                  .index(BY_BOOK)
                  .getAll(IDBKeyRange.only(this.id));
                tabsReq.onsuccess = () => {
                  try {
                    ({ notices } = syncRecords(
                      tx,
                      value,
                      tabsReq.result,
                      created,
                      record.revision,
                    ));
                  } catch (error) {
                    fail(error);
                  }
                };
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
        [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS],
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
        if (!this.#warm.checkpoints.size) this.#clearWarm();
        return [];
      }
      const slice = changes.filter((a) => a.revision > revision);
      if (
        slice.length === record.revision - revision &&
        slice[0]?.revision === revision + 1 &&
        slice.at(-1)?.revision === record.revision
      ) {
        if (!this.#warm.checkpoints.size) this.#clearWarm();
        return slice;
      }
    }
    const { after, latest } = await run(
      'readonly',
      (tx) => {
        const log: IDBRequest<LogRecord[]> = tx
          .objectStore(LOGS)
          .getAll(logAfter(this.id, revision));
        const book: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        return () => ({
          after: log.result,
          latest: isBook(book.result) ? book.result.revision : 0,
        });
      },
      [WORKBOOKS, LOGS],
    );
    if (revision >= latest) return [];
    if (after[0]?.revision !== revision + 1) return this.#up?.changesAfter(revision);
    return after.map(entryOf);
  }

  async accepted(ids: readonly string[]): Promise<Set<string>> {
    const record = await run(
      'readonly',
      (tx) => {
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        return () => req.result;
      },
      [WORKBOOKS],
    );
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
   * Folds accepted changes up to `revision` into a document, canvas, HTML, or slides tab using a
   * chunked binary checkpoint delta (`manifest` + `dirty` chunks - `deleted` chunks) in ONE IDB
   * transaction. Never touches `VERSIONS` unless `extra.versionSnapshot` is provided.
   */
  async foldTabCheckpoint(
    revision: number,
    of: string,
    engine: Exclude<CheckpointEngine, 'sheets'>,
    delta: CheckpointDelta,
    extra: {
      history?: HistoryEntry[];
      assets?: CanvasAsset[];
      assetIds?: string[];
      versionSnapshot?: { content: string; assets?: CanvasAsset[] };
    } = {},
  ): Promise<{ folded: boolean; versions?: SheetVersion[] }> {
    this.#clearWarm();
    const now = Date.now();
    const owner = contentKey(this.id, of);
    const stores = extra.versionSnapshot
      ? [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, ASSETS, VERSIONS]
      : [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, ASSETS];
    const outcome = await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const chunks = tx.objectStore(CHUNKS);
        const logs = tx.objectStore(LOGS);
        const assetsStore = tx.objectStore(ASSETS);
        let folded = false;
        let versions: SheetVersion[] | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record) || revision > record.revision) return;
          if (!record.book.tabs.some((t) => t.id === of)) return;
          if ((record.contents[of] ?? 0) >= revision) return;
          const cpReq: IDBRequest<CheckpointRecord | undefined> = checkpoints.get(owner);
          cpReq.onsuccess = () => {
            const prev = cpReq.result;
            const nextHistory = extra.history ? extra.history.slice(-200) : prev?.history;
            const nextAssets = extra.assets ?? prev?.assets;
            const nextAssetIds = extra.assetIds ?? prev?.assetIds;
            const updated: CheckpointRecord = {
              id: owner,
              book: this.id,
              engine,
              revision,
              manifest: delta.manifest,
              ...(nextAssets && { assets: nextAssets }),
              ...(nextAssetIds?.length && { assetIds: nextAssetIds }),
              ...(nextHistory?.length && { history: nextHistory }),
              updatedAt: now,
            };
            checkpoints.put(updated);
            for (const [key, data] of delta.dirty) {
              chunks.put({
                id: chunkKey(owner, key),
                owner,
                book: this.id,
                key,
                data,
              } satisfies ChunkRecord);
            }
            for (const key of delta.deleted) {
              chunks.delete(chunkKey(owner, key));
            }
            if (extra.assetIds?.length) keepPictureAssetIds(assetsStore, this.id, extra.assetIds);
            record.contents[of] = revision;
            record.updatedAt = now;
            workbooks.put(record);
            folded = true;
            trim(logs, workbooks, record, now);
            if (extra.versionSnapshot) {
              saveVersionInTx(
                tx.objectStore(VERSIONS),
                owner,
                this.id,
                extra.versionSnapshot.content,
                now,
                extra.versionSnapshot.assets,
                (res) => {
                  versions = res.versions;
                },
              );
            }
          };
        };
        return () => ({ folded, ...(versions && { versions }) });
      },
      stores,
    );
    if (outcome.folded) announce(of, now, { book: this.id, content: true });
    return outcome;
  }

  /**
   * Folds accepted changes up to `revision` into the grids' chunked binary checkpoint in ONE IDB
   * transaction. Only writes a version into `VERSIONS` when `keepVersion` is true, 5 minutes have
   * elapsed since `lastVersionAt`, or a folded log entry replaced the whole workbook.
   */
  async foldGridsCheckpoint(
    revision: number,
    delta: CheckpointDelta,
    extra: {
      assetIds?: string[];
      lastVersionAt?: number | undefined;
      keepVersion?: boolean;
      versionJson?: string;
    } = {},
  ): Promise<
    { versions?: SheetVersion[]; history: HistoryEntry[]; needsVersion?: boolean } | undefined
  > {
    this.#clearWarm();
    const now = Date.now();
    const owner = sheetsId(this.id);
    const maybeVersion =
      extra.keepVersion === true ||
      (extra.keepVersion !== false && now - (extra.lastVersionAt ?? -Infinity) >= VERSION_MS);
    return run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const chunks = tx.objectStore(CHUNKS);
        const logs = tx.objectStore(LOGS);
        const assetsStore = tx.objectStore(ASSETS);
        let result:
          | { versions?: SheetVersion[]; history: HistoryEntry[]; needsVersion?: boolean }
          | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record) || revision > record.revision) return;
          if (!record.book.tabs.some((t) => t.kind === 'sheet')) return;
          const from = record.contents.sheets ?? 0;
          if (from >= revision) return;
          const cpReq: IDBRequest<CheckpointRecord | undefined> = checkpoints.get(owner);
          const logReq: IDBRequest<LogRecord[]> = logs.getAll(
            IDBKeyRange.bound(logKey(this.id, from + 1), logKey(this.id, revision)),
          );
          logReq.onsuccess = () => {
            const prev = cpReq.result;
            const folded = logReq.result;
            const entries = folded
              .toReversed()
              .flatMap((a) =>
                (a.history ?? []).flatMap((h) =>
                  h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [],
                ),
              );
            const history = [...entries, ...(prev?.history ?? [])].slice(0, 100);
            const updated: CheckpointRecord = {
              id: owner,
              book: this.id,
              engine: 'sheets',
              revision,
              manifest: delta.manifest,
              ...(extra.assetIds?.length && { assetIds: extra.assetIds }),
              ...(history.length && { history }),
              updatedAt: now,
            };
            checkpoints.put(updated);
            for (const [key, data] of delta.dirty) {
              chunks.put({
                id: chunkKey(owner, key),
                owner,
                book: this.id,
                key,
                data,
              } satisfies ChunkRecord);
            }
            for (const key of delta.deleted) {
              chunks.delete(chunkKey(owner, key));
            }
            if (extra.assetIds?.length) keepPictureAssetIds(assetsStore, this.id, extra.assetIds);
            record.contents.sheets = revision;
            record.updatedAt = now;
            workbooks.put(record);
            result = { history };
            trim(logs, workbooks, record, now);
            const replaced = folded.some(({ change }) =>
              change.parts.some(
                (p) => p.kind === 'sheets' && p.ops.some((op) => op.type === 'replaceWorkbook'),
              ),
            );
            if (maybeVersion || replaced) {
              if (extra.versionJson !== undefined) {
                saveVersionInTx(
                  tx.objectStore(VERSIONS),
                  owner,
                  this.id,
                  extra.versionJson,
                  now,
                  undefined,
                  (res) => {
                    if (result) result.versions = res.versions;
                  },
                );
              } else if (replaced) {
                result.needsVersion = true;
              }
            }
          };
        };
        return () => result;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, ASSETS, VERSIONS],
    );
  }

  /** JSON fallback fold for a tab (used by `WorkbookSession.fold`). */
  async foldTab(
    revision: number,
    of: string,
    json: string,
    extra: { history?: HistoryEntry[]; assets?: CanvasAsset[]; versions?: boolean } = {},
  ): Promise<{ assets: CanvasAsset[]; versions: SheetVersion[] } | undefined> {
    this.#clearWarm();
    const now = Date.now();
    const owner = contentKey(this.id, of);
    const folded = await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const chunks = tx.objectStore(CHUNKS);
        const logs = tx.objectStore(LOGS);
        const assetsStore = tx.objectStore(ASSETS);
        let result: { assets: CanvasAsset[]; versions: SheetVersion[] } | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record) || revision > record.revision) return;
          if (!record.book.tabs.some((t) => t.id === of)) return;
          if ((record.contents[of] ?? 0) >= revision) return;
          const tab = record.book.tabs.find((t) => t.id === of);
          if (!tab) return;
          const cpReq: IDBRequest<CheckpointRecord | undefined> = checkpoints.get(owner);
          cpReq.onsuccess = () => {
            const prev = cpReq.result;
            result = { assets: prev?.assets ?? [], versions: [] };
            checkpoints.put({
              id: owner,
              book: this.id,
              engine: engineForKind(tab.kind),
              revision,
              json,
              ...(extra.history
                ? { history: extra.history.slice(-200) }
                : prev?.history
                  ? { history: prev.history }
                  : {}),
              ...(extra.assets
                ? { assets: extra.assets }
                : prev?.assets
                  ? { assets: prev.assets }
                  : {}),
              updatedAt: now,
            } satisfies CheckpointRecord);
            deleteByIndex(chunks, BY_OWNER, owner);
            if (!extra.assets) keepPictureAssetIds(assetsStore, this.id, namedAssets(json));
            record.contents[of] = revision;
            record.updatedAt = now;
            workbooks.put(record);
            trim(logs, workbooks, record, now);
            if (extra.versions) {
              saveVersionInTx(
                tx.objectStore(VERSIONS),
                owner,
                this.id,
                json,
                now,
                extra.assets,
                (res) => {
                  if (result) result.versions = res.versions;
                },
              );
            }
          };
        };
        return () => result;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, ASSETS, VERSIONS],
    );
    if (folded) announce(of, now, { book: this.id, content: true });
    return folded;
  }

  /** JSON fallback fold for grids (used by `WorkbookSession.fold`). */
  async foldGrids(
    revision: number,
    json: string,
    keepVersion?: boolean,
  ): Promise<{ versions: SheetVersion[]; history: HistoryEntry[] } | undefined> {
    this.#clearWarm();
    const now = Date.now();
    const owner = sheetsId(this.id);
    return run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const chunks = tx.objectStore(CHUNKS);
        const logs = tx.objectStore(LOGS);
        const assetsStore = tx.objectStore(ASSETS);
        let result: { versions: SheetVersion[]; history: HistoryEntry[] } | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record) || revision > record.revision) return;
          if (!record.book.tabs.some((t) => t.kind === 'sheet')) return;
          const from = record.contents.sheets ?? 0;
          if (from >= revision) return;
          const cpReq: IDBRequest<CheckpointRecord | undefined> = checkpoints.get(owner);
          const logReq: IDBRequest<LogRecord[]> = logs.getAll(
            IDBKeyRange.bound(logKey(this.id, from + 1), logKey(this.id, revision)),
          );
          logReq.onsuccess = () => {
            const prev = cpReq.result;
            const folded = logReq.result;
            const entries = folded
              .toReversed()
              .flatMap((a) =>
                (a.history ?? []).flatMap((h) =>
                  h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [],
                ),
              );
            const history = [...entries, ...(prev?.history ?? [])].slice(0, 100);
            checkpoints.put({
              id: owner,
              book: this.id,
              engine: 'sheets',
              revision,
              json,
              ...(history.length && { history }),
              updatedAt: now,
            } satisfies CheckpointRecord);
            deleteByIndex(chunks, BY_OWNER, owner);
            keepPictureAssetIds(assetsStore, this.id, namedAssets(json));
            record.contents.sheets = revision;
            record.updatedAt = now;
            workbooks.put(record);
            result = { versions: [], history };
            trim(logs, workbooks, record, now);
            const replaced = folded.some(({ change }) =>
              change.parts.some(
                (p) => p.kind === 'sheets' && p.ops.some((op) => op.type === 'replaceWorkbook'),
              ),
            );
            if (keepVersion || replaced) {
              saveVersionInTx(
                tx.objectStore(VERSIONS),
                owner,
                this.id,
                json,
                now,
                undefined,
                (res) => {
                  if (result) result.versions = res.versions;
                },
              );
            }
          };
        };
        return () => result;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, ASSETS, VERSIONS],
    );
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
  async #pull(up: Upstream, existing?: BookRecord | DeletedBook): Promise<void> {
    const record = isBook(existing) ? existing : undefined;
    const after = record && (await up.changesAfter(record.revision));
    if (after) {
      await load({ engines: ['book'] });
      await this.#take(up, after);
    } else {
      const snapshot = await up.snapshot();
      await load({ engines: ['book'] });
      if (snapshot) await this.#write(up, snapshot);
      else if (!record || !(await up.seed(await this.#snapshot(up, record))))
        throw new Error('There is no such workbook.');
    }
    this.#unfollowUp ??= up.follow((accepted) => {
      void this.#take(up, accepted).catch(() => undefined);
    });
  }

  /** Uploads missing asset bytes to `up` in parallel with bounded concurrency (matching downloads). */
  async #uploadMissingAssets(up: Upstream, named: readonly string[]): Promise<void> {
    if (!named.length) return;
    const have = await up.assets.has(named);
    const missing = named.filter((asset) => !have.has(asset));
    if (!missing.length) return;
    const concurrency = Math.min(6, missing.length);
    let next = 0;
    const worker = async () => {
      while (next < missing.length) {
        const asset = missing[next++];
        if (!asset) continue;
        const bytes = await this.#localAsset(asset);
        if (bytes) await up.assets.put(asset, bytes);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }

  /** The device's workbook as a snapshot, to start the upstream's log from. */
  async #snapshot(up: Upstream, record: BookRecord): Promise<Snapshot> {
    const contents: Snapshot['contents'] = [];
    for (const of of engines(record.book)) {
      if (of === 'book') continue;
      const content = await this.content(of);
      if (!content) continue;
      const { revision, json, checkpoint, assets } = content;
      contents.push({
        of,
        json,
        revision,
        ...(checkpoint && { checkpoint }),
        ...(assets && { assets }),
      });
    }
    const from = Math.min(record.revision, ...contents.map((c) => c.revision));
    const changes = (await this.changesAfter(from)) ?? [];
    const named = collectSnapshotAssets(contents, changes);
    await this.#uploadMissingAssets(up, named);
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
    const record = await run(
      'readonly',
      (tx) => {
        const req: IDBRequest<PictureAssetRecord | undefined> = tx
          .objectStore(ASSETS)
          .get(pictureAssetId(this.id, asset));
        return () => req.result;
      },
      [ASSETS],
    );
    return record && new Uint8Array(await record.bytes.arrayBuffer());
  }

  /** The workbook's missing asset bytes come from `up` (`fetchMissingAssets`). */
  #fetchFrom(up: Upstream): void {
    if (this.#sourced?.up === up) return;
    this.#sourced?.stop();
    this.#sourced = { up, stop: setAssetSource(this.id, (asset) => up.assets.get(asset)) };
  }

  /** Fetches the bytes of the assets `named` lists that the device lacks, in the background. */
  #fetchAssetIds(up: Upstream, named: readonly string[]): void {
    if (!named.length) return;
    this.#fetchFrom(up);
    void fetchMissingAssets(this.id, named).catch(() => undefined);
  }

  /** Replaces the device's copy of the workbook with the upstream's snapshot. */
  async #write(up: Upstream, snapshot: Snapshot): Promise<void> {
    this.#clearWarm();
    await load({ engines: ['book'] });
    this.#fetchAssetIds(up, collectSnapshotAssets(snapshot.contents, snapshot.changes));
    using latest = Book.from(snapshot.book);
    for (const { revision: at, change } of snapshot.changes)
      if (at > snapshot.bookRevision)
        for (const part of change.parts) if (part.kind === 'book') latest.apply(part.ops);
    const book = latest.value;
    const revision = Math.max(snapshot.revision, snapshot.changes.at(-1)?.revision ?? 0);
    const contents: Record<string, number> = { book: revision };
    for (const c of snapshot.contents) contents[c.of] = c.revision;
    const now = Date.now();
    const bookRecord: BookRecord = {
      id: bookKey(this.id),
      kind: 'book-model',
      revision,
      book,
      contents,
      recent: snapshot.changes.map((a) => a.change.id).slice(-RECENT),
      version: VERSION,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
    };
    let notices: SaveNotice[] = [];
    let createdCheckpoints = new Map<string, StoredCheckpoint>();
    await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const tabs = tx.objectStore(TABS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const chunks = tx.objectStore(CHUNKS);
        const logs = tx.objectStore(LOGS);
        const versions = tx.objectStore(VERSIONS);
        deleteByIndex(tabs, BY_BOOK, this.id);
        deleteByIndex(checkpoints, BY_BOOK, this.id);
        deleteByIndex(chunks, BY_BOOK, this.id);
        deleteByIndex(versions, BY_BOOK, this.id);
        logs.delete(logRange(this.id));
        workbooks.put(bookRecord);
        for (const entry of snapshot.changes) {
          logs.put({
            ...entry,
            id: logKey(this.id, entry.revision),
            book: this.id,
            kind: 'log',
            at: now,
          } satisfies LogRecord);
        }
        const created = new Map(snapshot.contents.map((c) => [c.of, c]));
        ({ notices, createdCheckpoints } = syncRecords(tx, book, [], created, revision, true));
        return () => undefined;
      },
      [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
      { durability: 'relaxed' },
    );
    // Patch per-checkpoint revision to match each content's snapshot revision.
    for (const c of snapshot.contents) {
      const cp = createdCheckpoints.get(c.of);
      if (cp) cp.revision = c.revision;
    }
    this.#setWarm({
      record: bookRecord,
      checkpoints: createdCheckpoints,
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

  /** Writes the upstream's changes after the device's revision; false when they do not follow. */
  async #keep(up: Upstream, entries: readonly Accepted[], from?: object): Promise<boolean> {
    this.#clearWarm();
    this.#fetchAssetIds(up, collectAcceptedAssets(entries));
    let notices: SaveNotice[] = [];
    let kept: Accepted[] = [];
    let follows = true;
    await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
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
          const { created, structure, value } = writeEntries(tx, this.id, record, fresh);
          kept = fresh;
          if (structure || created.size) {
            const tabsReq: IDBRequest<TabRecord[]> = tx
              .objectStore(TABS)
              .index(BY_BOOK)
              .getAll(IDBKeyRange.only(this.id));
            tabsReq.onsuccess = () => {
              ({ notices } = syncRecords(tx, value, tabsReq.result, created, record.revision));
            };
          }
        };
        return () => undefined;
      },
      [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS],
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

  /** A commit the upstream answers: waits for any initial background pull/seed first. */
  async #commitUp(
    up: Upstream,
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[],
  ): Promise<CommitResult> {
    if (this.#pulling) await this.#pulling;
    const named = collectCommitAssets(changes, notes);
    await this.#uploadMissingAssets(up, named);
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

/** The canvas or slides assets operations add, by their bytes' asset (CHANGE-ASSET-003). */
export function addedAssets(ops: readonly (CanvasOp | SlidesOp)[]): CanvasAsset[] {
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

/** A deck as a change applies to it. */
export function slidesEngine(deck: Deck): SlidesEngine {
  return {
    apply: (ops, context) => deck.apply(ops, context as unknown as SlidesContext),
    toJsonWithAssets: () => deck.toJsonWithAssets(),
    checkpointPacked: () => deck.checkpointPacked(),
  };
}

/** The slides operations of changes for one tab. */
const slidesOps = (changes: readonly Change[], tab: string) =>
  changes.flatMap((c) =>
    c.parts.flatMap((p) => (p.kind === 'slides' && p.tab === tab ? p.ops : [])),
  );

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

/** Hydrates a `Canvas` from a `StoredCheckpoint` (binary or JSON) + its asset bytes. */
export async function hydrateCanvas(
  book: string,
  tab: string,
  cp: StoredCheckpoint,
  { loading = false }: { loading?: boolean } = {},
): Promise<Canvas> {
  await load({ engines: ['canvas'] });
  if (cp.manifest) {
    const canvas = Canvas.fromCheckpoint(cp.manifest, cp.chunks ?? new Map(), {
      assets: workbookAssets(book),
    });
    try {
      const later = loading
        ? new Set(
            canvas
              .assets()
              .filter((a) => a.mime.startsWith('video/'))
              .map((a) => a.id),
          )
        : undefined;
      const bytes = await readCanvasAssets({ id: tab, book, assets: cp.assets ?? [] }, undefined, {
        later,
      });
      for (const [id, data] of bytes) {
        try {
          canvas.fillAsset(id, data);
        } catch {
          // Already populated or unknown asset id.
        }
      }
      return canvas;
    } catch (error) {
      canvas.free();
      throw error;
    }
  }
  const json = cp.json ?? '';
  const later = loading ? videoAssetsFromJson(json) : undefined;
  const bytes = await readCanvasAssets({ id: tab, book, assets: cp.assets ?? [] }, undefined, {
    later,
  });
  return Canvas.fromJson(json, bytes, { loading, assets: workbookAssets(book) });
}

function videoAssetsFromJson(json: string): Set<string> {
  try {
    const { assets } = JSON.parse(json) as { assets?: { id: string; mime: string }[] };
    return new Set((assets ?? []).filter((a) => a.mime.startsWith('video/')).map((a) => a.id));
  } catch {
    return new Set();
  }
}

/**
 * A document's, canvas's, HTML or slides tab's record as the log has it: its checkpoint folded
 * at a revision, with any changes after it applied (CHANGE-LOG-006, CHANGE-LOG-013).
 */
export async function latestTab(file: StoredDocument): Promise<StoredDocument> {
  const { book, id } = file;
  const read = await run(
    'readonly',
    (tx) => {
      const tabReq: IDBRequest<TabRecord | undefined> = tx.objectStore(TABS).get(id);
      const cpReq: IDBRequest<CheckpointRecord | undefined> = tx.objectStore(CHECKPOINTS).get(id);
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(id));
      const versionsReq: IDBRequest<VersionRecord[]> = tx
        .objectStore(VERSIONS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(id));
      const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
        .objectStore(WORKBOOKS)
        .get(bookKey(book));
      let logReq: IDBRequest<LogRecord[]> | undefined;
      bookReq.onsuccess = () => {
        if (isBook(bookReq.result)) {
          logReq = tx.objectStore(LOGS).getAll(logAfter(book, bookReq.result.contents[id] ?? 0));
        }
      };
      return () => ({
        tab: tabReq.result,
        cp: cpReq.result,
        chunks: chunksReq.result,
        versions: versionsReq.result,
        log: logReq?.result ?? [],
      });
    },
    [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
  );

  const base: StoredDocument = read.tab ? tabToFileRecord(read.tab) : { ...file };
  const cp = read.cp;
  const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const c of read.chunks) chunkMap.set(c.key, c.data);
  const versions = read.versions.length ? toSheetVersions(read.versions) : undefined;
  const changes = read.log
    .filter((a) => a.change.parts.some((p) => partOf(p) === id))
    .map((a) => a.change);

  if (!cp) return base;
  const storedCp: StoredCheckpoint = {
    id: cp.id,
    book: cp.book,
    engine: cp.engine,
    revision: cp.revision,
    ...(cp.manifest && { manifest: cp.manifest, chunks: chunkMap }),
    ...(cp.json !== undefined && { json: cp.json }),
    ...(cp.assets && { assets: cp.assets }),
    ...(cp.assetIds && { assetIds: cp.assetIds }),
    history: cp.history ?? [],
    updatedAt: cp.updatedAt,
  };

  if (!changes.length) {
    const content = await checkpointToJson(storedCp);
    return {
      ...base,
      content,
      ...(cp.assets && { assets: cp.assets }),
      ...(cp.history && { history: cp.history }),
      ...(versions && { versions }),
      updatedAt: Math.max(base.updatedAt, cp.updatedAt),
    };
  }

  await Promise.all([load({ engines: ['book'] }), loadEngine(cp.engine)]);
  const neededAssets = [
    ...(cp.assetIds ?? (cp.json ? namedAssets(cp.json) : [])),
    ...(cp.assets?.map((a) => a.asset) ?? []),
    ...collectChangeAssets(changes),
  ];
  if (neededAssets.length) await loadPictureAssetIds(book, neededAssets);
  const only = { only: (engine: string) => engine === id, accepted: true };

  if (cp.engine === 'slides') {
    using deck = storedCp.manifest
      ? Deck.fromCheckpoint(storedCp.manifest, chunkMap, { assets: workbookAssets(book) })
      : Deck.fromJson(
          storedCp.json ?? '',
          await readCanvasAssets({ id, book, assets: cp.assets ?? [] }),
          { assets: workbookAssets(book) },
        );
    const holder = {
      book: scratchBook(book, id),
      document: none,
      sheets: none,
      canvas: none,
      slides: (tab: string) => (tab === id ? slidesEngine(deck) : undefined),
    };
    try {
      for (const change of changes) applyChange(change, holder, only);
    } finally {
      holder.book.free();
    }
    const assets = [...(cp.assets ?? []), ...addedAssets(slidesOps(changes, id))];
    return {
      ...base,
      content: deck.toJson({ assetData: false }),
      assets,
      ...(versions && { versions }),
      updatedAt: Math.max(base.updatedAt, cp.updatedAt),
    };
  }

  if (cp.engine === 'canvas') {
    using canvas = await hydrateCanvas(book, id, storedCp);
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
    const assets = [...(cp.assets ?? []), ...addedAssets(canvasOps(changes, id))];
    return {
      ...base,
      content: canvas.toJson({ assetData: false }),
      assets,
      updatedAt: Math.max(base.updatedAt, cp.updatedAt),
    };
  }

  using doc = storedCp.manifest
    ? Document.fromCheckpoint(storedCp.manifest, chunkMap, { assets: workbookAssets(book) })
    : Document.fromJson(storedCp.json ?? '', { assets: workbookAssets(book) });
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
  return {
    ...base,
    content: doc.toJson(),
    ...(cp.history && { history: cp.history }),
    updatedAt: Math.max(base.updatedAt, cp.updatedAt),
  };
}

/**
 * The grids' record as the log has them: the checkpoint folded at a revision, with any changes
 * after it applied (CHANGE-LOG-006). For readers of the grids other than an open copy.
 */
export async function latestGrids(book: string): Promise<StoredDocument | undefined> {
  const owner = sheetsId(book);
  const read = await run(
    'readonly',
    (tx) => {
      const cpReq: IDBRequest<CheckpointRecord | undefined> = tx
        .objectStore(CHECKPOINTS)
        .get(owner);
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(owner));
      const versionsReq: IDBRequest<VersionRecord[]> = tx
        .objectStore(VERSIONS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(owner));
      const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
        .objectStore(WORKBOOKS)
        .get(bookKey(book));
      let logReq: IDBRequest<LogRecord[]> | undefined;
      bookReq.onsuccess = () => {
        if (isBook(bookReq.result)) {
          logReq = tx.objectStore(LOGS).getAll(logAfter(book, bookReq.result.contents.sheets ?? 0));
        }
      };
      return () => ({
        cp: cpReq.result,
        chunks: chunksReq.result,
        versions: versionsReq.result,
        book: bookReq.result,
        log: logReq?.result ?? [],
      });
    },
    [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
  );
  if (!read.cp) return undefined;
  const cp = read.cp;
  const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const c of read.chunks) chunkMap.set(c.key, c.data);
  const bookRec = isBook(read.book) ? read.book : undefined;
  const versions = read.versions.length ? toSheetVersions(read.versions) : undefined;
  const base: StoredDocument = {
    id: owner,
    book,
    bookName: bookRec?.book.name ?? '',
    name: '',
    tab: -1,
    kind: 'sheets',
    content: '',
    createdAt: bookRec?.createdAt ?? cp.updatedAt,
    updatedAt: cp.updatedAt,
    lastOpenedAt: bookRec?.lastOpenedAt ?? cp.updatedAt,
    ...(cp.history && { history: cp.history }),
    ...(versions && { versions }),
  };

  const hasSheetChanges = read.log.some((a) => a.change.parts.some((p) => p.kind === 'sheets'));
  const storedCp: StoredCheckpoint = {
    id: cp.id,
    book: cp.book,
    engine: 'sheets',
    revision: cp.revision,
    ...(cp.manifest && { manifest: cp.manifest, chunks: chunkMap }),
    ...(cp.json !== undefined && { json: cp.json }),
    ...(cp.assetIds && { assetIds: cp.assetIds }),
    history: cp.history ?? [],
    updatedAt: cp.updatedAt,
  };
  if (!hasSheetChanges) {
    return { ...base, content: await checkpointToJson(storedCp) };
  }
  await load({ engines: ['sheets'] });
  const assetIds = [
    ...(cp.assetIds ?? (cp.json ? namedAssets(cp.json) : [])),
    ...collectAcceptedAssets(read.log),
  ];
  if (assetIds.length) await loadPictureAssetIds(book, assetIds);
  using grids = storedCp.manifest
    ? Sheets.fromCheckpoint(storedCp.manifest, chunkMap, { assets: workbookAssets(book) })
    : Sheets.fromJson(storedCp.json ?? '', { assets: workbookAssets(book) });
  applySheets(grids, read.log);
  const history = [
    ...read.log
      .toReversed()
      .flatMap((a) =>
        (a.history ?? []).flatMap((h) => (h.tab === 'sheets' ? (h.entries as HistoryEntry[]) : [])),
      ),
    ...(cp.history ?? []),
  ].slice(0, 100);
  return { ...base, content: grids.toJson(), history };
}

/**
 * Hydrates a document tab directly from its IDB v2 binary checkpoint (+ trailing log), avoiding
 * `checkpointToJson()` -> `Document.fromJson()` double-hydration. Caller owns and must `free()`.
 */
export async function openLatestDocument(
  id: string,
): Promise<{ model: Document; record: StoredDocument } | undefined> {
  const read = await run(
    'readonly',
    (tx) => {
      const tabReq: IDBRequest<TabRecord | undefined> = tx.objectStore(TABS).get(id);
      const cpReq: IDBRequest<CheckpointRecord | undefined> = tx.objectStore(CHECKPOINTS).get(id);
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(id));
      let logReq: IDBRequest<LogRecord[]> | undefined;
      tabReq.onsuccess = () => {
        const tab = tabReq.result;
        if (!tab) return;
        const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(tab.book));
        bookReq.onsuccess = () => {
          if (isBook(bookReq.result)) {
            logReq = tx
              .objectStore(LOGS)
              .getAll(logAfter(tab.book, bookReq.result.contents[id] ?? 0));
          }
        };
      };
      return () => ({
        tab: tabReq.result,
        cp: cpReq.result,
        chunks: chunksReq.result,
        log: logReq?.result ?? [],
      });
    },
    [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS],
  );
  if (!read.tab || !read.cp || read.cp.engine !== 'document') return undefined;
  const cp = read.cp;
  const book = read.tab.book;
  const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const c of read.chunks) chunkMap.set(c.key, c.data);
  const changes = read.log
    .filter((a) => a.change.parts.some((p) => partOf(p) === id))
    .map((a) => a.change);
  await (changes.length
    ? Promise.all([load({ engines: ['book'] }), load({ engines: ['docs'] })])
    : load({ engines: ['docs'] }));
  const neededAssets = [
    ...(cp.assetIds ?? (cp.json ? namedAssets(cp.json) : [])),
    ...collectChangeAssets(changes),
  ];
  if (neededAssets.length) await loadPictureAssetIds(book, neededAssets);
  const model = cp.manifest
    ? Document.fromCheckpoint(cp.manifest, chunkMap, { assets: workbookAssets(book) })
    : Document.fromJson(cp.json ?? '', { assets: workbookAssets(book) });
  if (changes.length) {
    const holder = {
      book: scratchBook(book, id),
      document: (tab: string) => (tab === id ? model : undefined),
      sheets: none,
      canvas: none,
    };
    const only = { only: (engine: string) => engine === id, accepted: true };
    try {
      for (const change of changes) applyChange(change, holder, only);
    } catch (error) {
      model.free();
      throw error;
    } finally {
      holder.book.free();
    }
  }
  const base = tabToFileRecord(read.tab);
  return {
    model,
    record: { ...base, updatedAt: Math.max(base.updatedAt, cp.updatedAt) },
  };
}

/**
 * Hydrates a workbook's sheets engine directly from its IDB v2 binary checkpoint (+ batched
 * `applyAccepted` replay of trailing log), avoiding `checkpointToJson()` -> `Workbook.fromJson()`.
 * Caller owns and must `free()`.
 */
export async function openLatestGrids(book: string): Promise<Sheets | undefined> {
  const owner = sheetsId(book);
  const read = await run(
    'readonly',
    (tx) => {
      const cpReq: IDBRequest<CheckpointRecord | undefined> = tx
        .objectStore(CHECKPOINTS)
        .get(owner);
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(owner));
      const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
        .objectStore(WORKBOOKS)
        .get(bookKey(book));
      let logReq: IDBRequest<LogRecord[]> | undefined;
      bookReq.onsuccess = () => {
        if (isBook(bookReq.result)) {
          logReq = tx.objectStore(LOGS).getAll(logAfter(book, bookReq.result.contents.sheets ?? 0));
        }
      };
      return () => ({
        cp: cpReq.result,
        chunks: chunksReq.result,
        log: logReq?.result ?? [],
      });
    },
    [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS],
  );
  if (!read.cp) return undefined;
  const cp = read.cp;
  const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const c of read.chunks) chunkMap.set(c.key, c.data);
  await load({ engines: ['sheets'] });
  const assetIds = [
    ...(cp.assetIds ?? (cp.json ? namedAssets(cp.json) : [])),
    ...collectAcceptedAssets(read.log),
  ];
  if (assetIds.length) await loadPictureAssetIds(book, assetIds);
  const grids = cp.manifest
    ? Sheets.fromCheckpoint(cp.manifest, chunkMap, { assets: workbookAssets(book) })
    : Sheets.fromJson(cp.json ?? '', { assets: workbookAssets(book) });
  try {
    if (read.log.length) applySheets(grids, read.log);
  } catch (error) {
    grids.free();
    throw error;
  }
  return grids;
}

/**
 * Hydrates a canvas/HTML tab directly from its IDB v2 binary checkpoint (+ trailing log),
 * avoiding `checkpointToJson()` -> `Canvas.fromJson()` double-hydration. Caller owns and must `free()`.
 */
export async function openLatestCanvas(
  id: string,
  { withAssets = true }: { withAssets?: boolean } = {},
): Promise<{ canvas: Canvas; record: StoredDocument } | undefined> {
  const read = await run(
    'readonly',
    (tx) => {
      const tabReq: IDBRequest<TabRecord | undefined> = tx.objectStore(TABS).get(id);
      const cpReq: IDBRequest<CheckpointRecord | undefined> = tx.objectStore(CHECKPOINTS).get(id);
      const chunksReq: IDBRequest<ChunkRecord[]> = tx
        .objectStore(CHUNKS)
        .index(BY_OWNER)
        .getAll(IDBKeyRange.only(id));
      let logReq: IDBRequest<LogRecord[]> | undefined;
      tabReq.onsuccess = () => {
        const tab = tabReq.result;
        if (!tab) return;
        const bookReq: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(tab.book));
        bookReq.onsuccess = () => {
          if (isBook(bookReq.result)) {
            logReq = tx
              .objectStore(LOGS)
              .getAll(logAfter(tab.book, bookReq.result.contents[id] ?? 0));
          }
        };
      };
      return () => ({
        tab: tabReq.result,
        cp: cpReq.result,
        chunks: chunksReq.result,
        log: logReq?.result ?? [],
      });
    },
    [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS],
  );
  if (!read.tab || !read.cp || read.cp.engine !== 'canvas') return undefined;
  const cp = read.cp;
  const book = read.tab.book;
  const chunkMap = new Map<string, Uint8Array<ArrayBuffer>>();
  for (const c of read.chunks) chunkMap.set(c.key, c.data);
  const changes = read.log
    .filter((a) => a.change.parts.some((p) => partOf(p) === id))
    .map((a) => a.change);
  await (changes.length
    ? Promise.all([load({ engines: ['book'] }), load({ engines: ['canvas'] })])
    : load({ engines: ['canvas'] }));
  const neededChangeAssets = collectChangeAssets(changes);
  if (neededChangeAssets.length) await loadPictureAssetIds(book, neededChangeAssets);
  const storedCp: StoredCheckpoint = {
    id: cp.id,
    book: cp.book,
    engine: 'canvas',
    revision: cp.revision,
    ...(cp.manifest && { manifest: cp.manifest, chunks: chunkMap }),
    ...(cp.json !== undefined && { json: cp.json }),
    ...(cp.assets && { assets: cp.assets }),
    history: cp.history ?? [],
    updatedAt: cp.updatedAt,
  };
  let canvas: Canvas;
  if (withAssets) {
    canvas = await hydrateCanvas(book, id, storedCp);
  } else if (storedCp.manifest) {
    canvas = Canvas.fromCheckpoint(storedCp.manifest, chunkMap, { assets: workbookAssets(book) });
  } else {
    canvas = Canvas.fromJson(storedCp.json ?? '', undefined, {
      loading: true,
      assets: workbookAssets(book),
    });
  }
  if (changes.length) {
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
    const only = { only: (engine: string) => engine === id, accepted: true };
    try {
      for (const change of changes) applyChange(change, holder, only);
    } catch (error) {
      canvas.free();
      throw error;
    } finally {
      holder.book.free();
    }
  }
  const assets = [...(cp.assets ?? []), ...addedAssets(canvasOps(changes, id))];
  const base = tabToFileRecord(read.tab);
  return {
    canvas,
    record: {
      ...base,
      ...(assets.length && { assets }),
      updatedAt: Math.max(base.updatedAt, cp.updatedAt),
    },
  };
}

/** The book record of a new workbook, worked out from its records (CHANGE-LOG-001). */
export function newBookRecord(book: string, records: FileRecord[]): BookRecord {
  using checked = checkedBook(bookOf(book, records));
  const now = Date.now();
  const createdAt = records.length ? Math.min(now, ...records.map((r) => r.createdAt)) : now;
  return {
    id: bookKey(book),
    kind: 'book-model',
    revision: 0,
    book: checked.value,
    contents: {},
    version: VERSION,
    createdAt,
    updatedAt: now,
    lastOpenedAt: now,
  };
}
