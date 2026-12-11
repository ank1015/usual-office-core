// A workbook's log on the device (IndexedDB v3, spec/changes "The log", decision 0038):
// - `workbooks`: the book record: the book, the revisions of its log and of each engine's
//   content, the IDs of the latest changes accepted, and its dates
// - `checkpoints`: each engine's content: a binary checkpoint's manifest, or its JSON, with the
//   assets it names and its Show Changes
// - `chunks`: a binary checkpoint's chunks, by owner (`<book>/sheets`, or a tab's ID)
// - `logs`: the accepted changes
// - `versions`: versions of an engine's content, kept apart from its latest
// - `assets`: asset bytes, by workbook (CHANGE-ASSET-001)
// A log may follow a log elsewhere (`withLocalCache`, CHANGE-BACKEND-003): it keeps a copy of it,
// commits to it, and gives the device's copy when it is offline.

import {
  AssetStore,
  Document,
  load,
  namedAssets,
  unpackCheckpoint,
  type CheckpointDelta,
} from '@usual-office/core';
import type {
  Accepted,
  BackendAssets,
  CanvasAsset,
  CheckpointContent,
  CommitNote,
  CommitResult,
  Content,
  Snapshot,
  SnapshotContent,
  Upstream,
  Version,
  WorkbookLog,
} from '@usual-office/core/backend';
import { Book, partOf, type BookValue, type Change } from '@usual-office/core/book';
import { Canvas } from '@usual-office/core/canvas';
import { Sheets } from '@usual-office/core/sheets';
import { Deck } from '@usual-office/core/slides';

import {
  ASSETS,
  assetKey,
  bookKey,
  BY_BOOK,
  BY_OWNER,
  CHECKPOINTS,
  chunkKey,
  CHUNKS,
  contentKey,
  databaseName,
  deleteByIndex,
  LOGS,
  logKey,
  logRange,
  run,
  VERSIONS,
  WORKBOOKS,
} from './db.ts';

/** Engine identifier stored on each checkpoint record. */
export type CheckpointEngine = 'document' | 'sheets' | 'canvas' | 'slides';

/** `workbooks` record: the book model, log/content revisions, and dates (no content). */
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
  /** When it was last opened on this device (`IndexedDbBackend.opened`). */
  lastOpenedAt: number;
  /** The tab shown when it was last opened on this device. */
  lastTab?: string;
};

/** Tombstone kept in `workbooks` for a deleted workbook. */
export type DeletedBook = { id: string; kind: 'book-model'; deleted: true };

/** `logs` record: one accepted change. */
export type LogRecord = Accepted & { id: string; book: string; kind: 'log'; at: number };

/** `checkpoints` record: an engine's content, as a binary checkpoint's manifest or as JSON. */
export type CheckpointRecord = {
  id: string;
  book: string;
  engine: CheckpointEngine;
  revision: number;
  manifest?: Uint8Array<ArrayBuffer>;
  json?: string;
  assets?: CanvasAsset[];
  /** The asset IDs a binary checkpoint names; none when not known (one an upstream gave). */
  assetIds?: string[];
  /** Its Show Changes, latest last. */
  history?: unknown[];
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

/** `versions` record: a version of an engine's content; `content` is its JSON. */
export type VersionRecord = {
  id: string;
  owner: string;
  book: string;
  at: number;
  content: string;
  assets?: CanvasAsset[];
};

/** `assets` record: an asset's bytes, kept once per workbook. */
export type AssetRecord = {
  id: string;
  book: string;
  kind: 'picture-asset';
  asset: string;
  bytes: Blob;
  /** When the bytes were last put. */
  at?: number;
};

const VERSION = 2;

const logAfter = (book: string, revision: number) =>
  IDBKeyRange.bound(logKey(book, revision + 1), `${book}/log/￿`);
/** Changes are kept this long after every engine has folded them, for pages asleep; asset bytes
 * no content names are kept this long after they are put, for the change that will name them. */
const KEEP_MS = 10 * 60_000;
/** How many accepted change IDs the book record keeps. */
const RECENT = 1000;
/** How many Show Changes entries a content keeps. */
const HISTORY = 200;
/** Version retention budget (50 versions or 20 MiB per owner). */
const MAX_VERSIONS = 50;
const VERSION_BUDGET = 20 * 1024 * 1024;
const SINGLE_VERSION_LIMIT = 120 * 1024 * 1024;
/** How many asset bytes are fetched from or sent to an upstream at once. */
const AT_ONCE = 6;

const ASSET_ID = /^[0-9a-f]{64}$/;

export function engineForKind(kind: string): CheckpointEngine {
  if (kind === 'sheet' || kind === 'sheets') return 'sheets';
  if (kind === 'canvas' || kind === 'html') return 'canvas';
  if (kind === 'slides') return 'slides';
  return 'document';
}

/** The engine whose content `of` is in a book (`sheets` or a tab's ID); none if it has none. */
function engineOf(book: BookValue, of: string): CheckpointEngine | undefined {
  if (of === 'sheets') return book.tabs.some((t) => t.kind === 'sheet') ? 'sheets' : undefined;
  const tab = book.tabs.find((t) => t.id === of);
  return tab && tab.kind !== 'sheet' ? engineForKind(tab.kind) : undefined;
}

/** The engines a workbook's content is kept for: the book, the grids, each other tab. */
function engines(value: BookValue): Set<string> {
  const all = new Set(['book']);
  for (const tab of value.tabs) all.add(tab.kind === 'sheet' ? 'sheets' : tab.id);
  return all;
}

// Asset IDs named by changes and content, without stringifying large JSON twice.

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
    for (const item of value) addObjectAssets(item, out);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'asset' && typeof v === 'string' && ASSET_ID.test(v)) out.add(v);
    else addObjectAssets(v, out);
  }
}

function addContentAssets(
  content: { json?: string; assets?: CanvasAsset[] | undefined },
  out: Set<string>,
): void {
  if (content.json) addJsonAssets(content.json, out);
  for (const entry of content.assets ?? []) if (ASSET_ID.test(entry.asset)) out.add(entry.asset);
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

/** The asset IDs that contents, changes and the contents they create name. */
function collectAssets(
  contents: readonly { json?: string; assets?: CanvasAsset[] | undefined }[],
  changes: readonly { change: Change; created?: Content[] | undefined }[],
): string[] {
  const out = new Set<string>();
  for (const content of contents) addContentAssets(content, out);
  for (const { change, created } of changes) {
    addChangeAssets(change, out);
    for (const content of created ?? []) addContentAssets(content, out);
  }
  return [...out];
}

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

/** Version records as `Version`s, newest first. */
function toVersions(records: readonly VersionRecord[]): Version[] {
  return records
    .toSorted((a, b) => b.at - a.at)
    .map(({ id, at, content, assets }) => ({
      id,
      at,
      json: content,
      ...(assets?.length && { assets }),
    }));
}

/**
 * Adds a version of an owner's content to `VERSIONS` in the caller's transaction, unless it is
 * the newest's, and lets go of the oldest past 50 versions or 20 MiB. Calls `done` with the
 * versions, newest first.
 */
function saveVersionInTx(
  versionsStore: IDBObjectStore,
  owner: string,
  book: string,
  content: string,
  at: number,
  assets: CanvasAsset[] | undefined,
  done?: (versions: Version[]) => void,
): void {
  const req: IDBRequest<VersionRecord[]> = versionsStore
    .index(BY_OWNER)
    .getAll(IDBKeyRange.only(owner));
  req.onsuccess = () => {
    const existing = req.result.toSorted((a, b) => b.at - a.at);
    const size = new Blob([content]).size;
    if (existing[0]?.content === content || size > SINGLE_VERSION_LIMIT) {
      done?.(toVersions(existing));
      return;
    }
    const added: VersionRecord = {
      id: crypto.randomUUID(),
      owner,
      book,
      // Newer than the newest, so the order holds within a millisecond.
      at: Math.max(at, (existing[0]?.at ?? 0) + 1),
      content,
      ...(assets?.length && { assets }),
    };
    const kept: VersionRecord[] = [added];
    let bytes = size;
    for (const prev of existing) {
      bytes += new Blob([prev.content]).size;
      if (kept.length >= MAX_VERSIONS || bytes > VERSION_BUDGET) versionsStore.delete(prev.id);
      else kept.push(prev);
    }
    versionsStore.put(added);
    done?.(toVersions(kept));
  };
}

/**
 * Writes a checkpoint's chunks in the caller's transaction: its dirty chunks put and its deleted
 * ones deleted, after every chunk the owner had when `replace`.
 */
function writeChunks(
  store: IDBObjectStore,
  owner: string,
  book: string,
  delta: CheckpointDelta | undefined,
  replace: boolean,
): void {
  const write = () => {
    for (const [key, data] of delta?.dirty ?? []) {
      store.put({ id: chunkKey(owner, key), owner, book, key, data } satisfies ChunkRecord);
    }
    for (const key of delta?.deleted ?? []) store.delete(chunkKey(owner, key));
  };
  if (replace) deleteByIndex(store, BY_OWNER, owner, write);
  else write();
}

/** A binary checkpoint as given: a chunked delta, or a packed blob. */
const deltaOf = (binary: Uint8Array | CheckpointDelta | undefined) =>
  binary === undefined
    ? undefined
    : binary instanceof Uint8Array
      ? unpackCheckpoint(binary)
      : binary;

/** Writes an engine's first content (a created tab's, a snapshot's) in place of any it had. */
function writeContent(
  tx: IDBTransaction,
  book: string,
  engine: CheckpointEngine,
  revision: number,
  content: Content | SnapshotContent,
  now: number,
): void {
  const owner = contentKey(book, content.of);
  const delta = deltaOf(content.checkpoint ?? ('packed' in content ? content.packed : undefined));
  tx.objectStore(CHECKPOINTS).put({
    id: owner,
    book,
    engine,
    revision,
    ...(delta
      ? { manifest: delta.manifest, ...(content.json && { assetIds: namedAssets(content.json) }) }
      : { json: content.json ?? '' }),
    ...(content.assets && { assets: content.assets }),
    ...(content.history?.length && { history: content.history.slice(-HISTORY) }),
    updatedAt: now,
  } satisfies CheckpointRecord);
  writeChunks(tx.objectStore(CHUNKS), owner, book, delta, true);
}

/**
 * Keeps the content of the engines a book's changes add and lets go of the content of those they
 * remove, in the caller's transaction. Answers whether any was removed.
 */
function syncContents(
  tx: IDBTransaction,
  book: string,
  before: BookValue | undefined,
  after: BookValue,
  created: ReadonlyMap<string, { content: Content | SnapshotContent; revision: number }>,
  now: number,
): boolean {
  for (const [of, { content, revision }] of created) {
    const engine = engineOf(after, of);
    if (engine) writeContent(tx, book, engine, revision, content, now);
  }
  const kept = engines(after);
  let removed = false;
  for (const of of before ? engines(before) : []) {
    if (kept.has(of)) continue;
    const owner = contentKey(book, of);
    tx.objectStore(CHECKPOINTS).delete(owner);
    deleteByIndex(tx.objectStore(CHUNKS), BY_OWNER, owner);
    deleteByIndex(tx.objectStore(VERSIONS), BY_OWNER, owner);
    removed = true;
  }
  return removed;
}

/**
 * Writes accepted changes into `LOGS` and the book record, the contents they create into
 * `CHECKPOINTS`, in the caller's transaction. Answers whether a tab's content was let go.
 */
function writeEntries(
  tx: IDBTransaction,
  id: string,
  record: BookRecord,
  entries: readonly Accepted[],
): boolean {
  const now = Date.now();
  const logsStore = tx.objectStore(LOGS);
  const before = record.book;
  using book = Book.from(record.book);
  const created = new Map<string, { content: Content; revision: number }>();
  let structure = false;
  for (const entry of entries) {
    for (const part of entry.change.parts)
      if (part.kind === 'book') {
        book.apply(part.ops);
        structure = true;
      }
    for (const content of entry.created ?? []) {
      created.set(content.of, { content, revision: entry.revision });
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
  const latest = entries.at(-1)?.revision ?? record.revision;
  record.revision = latest;
  record.book = book.value;
  record.contents.book = latest;
  record.updatedAt = now;
  record.recent = [...(record.recent ?? []), ...entries.map((e) => e.change.id)].slice(-RECENT);
  const removed =
    structure || created.size ? syncContents(tx, id, before, record.book, created, now) : false;
  tx.objectStore(WORKBOOKS).put(record);
  return removed;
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

/** The Show Changes entries of `of` that changes carry, oldest first. */
const historyOf = (entries: readonly Accepted[], of: string): unknown[] =>
  entries.flatMap((a) => (a.history ?? []).flatMap((h) => (h.tab === of ? h.entries : [])));

/** An engine's content written as JSON, from its binary checkpoint, with an asset store of its
 * own: the bytes of the assets it names are not needed to name them. */
export async function checkpointJson(
  engine: CheckpointEngine,
  delta: CheckpointDelta,
): Promise<string> {
  const chunks = new Map(delta.dirty);
  const options = { assets: new AssetStore() };
  switch (engine) {
    case 'document': {
      await load({ engines: ['docs'] });
      using doc = Document.fromCheckpoint(delta.manifest, chunks, options);
      return doc.toJson();
    }
    case 'sheets': {
      await load({ engines: ['sheets'] });
      using grids = Sheets.fromCheckpoint(delta.manifest, chunks, options);
      return grids.toJson();
    }
    case 'slides': {
      await load({ engines: ['slides'] });
      using deck = Deck.fromCheckpoint(delta.manifest, chunks, options);
      return deck.toJson({ assetData: false });
    }
    case 'canvas': {
      await load({ engines: ['canvas'] });
      using canvas = Canvas.fromCheckpoint(delta.manifest, chunks, options);
      return canvas.toJson({ assetData: false });
    }
  }
}

// Asset bytes, by workbook.

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function putAsset(book: string, asset: string, bytes: Uint8Array): Promise<void> {
  await run(
    'readwrite',
    (tx) => {
      tx.objectStore(ASSETS).put({
        id: assetKey(book, asset),
        book,
        kind: 'picture-asset',
        asset,
        bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
        at: Date.now(),
      } satisfies AssetRecord);
      return () => undefined;
    },
    [ASSETS],
  );
}

async function getAsset(book: string, asset: string): Promise<Uint8Array | undefined> {
  const record = await run(
    'readonly',
    (tx) => {
      const req: IDBRequest<AssetRecord | undefined> = tx
        .objectStore(ASSETS)
        .get(assetKey(book, asset));
      return () => req.result;
    },
    [ASSETS],
  );
  return record && new Uint8Array(await record.bytes.arrayBuffer());
}

function hasAssets(book: string, ids: readonly string[]): Promise<Set<string>> {
  if (!ids.length) return Promise.resolve(new Set());
  return run(
    'readonly',
    (tx) => {
      const store = tx.objectStore(ASSETS);
      const keys = ids.map((asset) => store.getKey(assetKey(book, asset)));
      return () => new Set(ids.filter((_, i) => keys[i]?.result !== undefined));
    },
    [ASSETS],
  );
}

/** Runs `job` on each item, `AT_ONCE` at a time. */
async function each<T>(items: readonly T[], job: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await job(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
}

/**
 * Deletes the asset bytes of a workbook that none of its contents, versions or changes still in
 * its log name (CHANGE-ASSET-001), except those put a short while ago, which a change about to be
 * committed may name. Nothing is deleted while a binary checkpoint's assets are not known.
 */
export async function pruneAssets(book: string): Promise<string[]> {
  const now = Date.now();
  return run(
    'readwrite',
    (tx) => {
      const checkpoints: IDBRequest<CheckpointRecord[]> = tx
        .objectStore(CHECKPOINTS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      const versions: IDBRequest<VersionRecord[]> = tx
        .objectStore(VERSIONS)
        .index(BY_BOOK)
        .getAll(IDBKeyRange.only(book));
      const logs: IDBRequest<LogRecord[]> = tx.objectStore(LOGS).getAll(logRange(book));
      const store = tx.objectStore(ASSETS);
      const assets: IDBRequest<AssetRecord[]> = store.index(BY_BOOK).getAll(IDBKeyRange.only(book));
      const deleted: string[] = [];
      assets.onsuccess = () => {
        const named = new Set<string>();
        for (const cp of checkpoints.result) {
          if (cp.manifest && !cp.assetIds && (cp.engine === 'document' || cp.engine === 'sheets'))
            return;
          for (const id of cp.assetIds ?? []) named.add(id);
          addContentAssets(cp, named);
        }
        for (const v of versions.result) addContentAssets({ ...v, json: v.content }, named);
        for (const id of collectAssets([], logs.result)) named.add(id);
        for (const record of assets.result) {
          if (named.has(record.asset) || now - (record.at ?? 0) <= KEEP_MS) continue;
          store.delete(record.id);
          deleted.push(record.asset);
        }
      };
      return () => deleted;
    },
    [CHECKPOINTS, VERSIONS, LOGS, ASSETS],
  );
}

// Who is told of what: this page's logs of a workbook and its other pages', of the changes
// accepted; the backend's watchers, of the list changing.

type LogMessage = { book: string; accepted: Accepted[] };
type Follower = { session: object; listener: (accepted: readonly Accepted[]) => void };
const followers = new Map<string, Set<Follower>>();
let logChannel: BroadcastChannel | undefined;
const watchers = new Set<() => void>();
let listChannel: BroadcastChannel | undefined;

function tell(book: string, accepted: Accepted[], from?: object) {
  for (const follower of followers.get(book) ?? [])
    if (follower.session !== from) follower.listener(structuredClone(accepted));
}

function listenToLogs(): BroadcastChannel {
  if (!logChannel) {
    logChannel = new BroadcastChannel(`${databaseName()}:log`);
    logChannel.addEventListener('message', ({ data }: MessageEvent<LogMessage>) =>
      tell(data.book, data.accepted),
    );
  }
  return logChannel;
}

function listenToList(): BroadcastChannel {
  if (!listChannel) {
    listChannel = new BroadcastChannel(`${databaseName()}:list`);
    listChannel.addEventListener('message', () => {
      for (const watcher of watchers) watcher();
    });
  }
  return listChannel;
}

/** Tells this page's logs, and the device's other pages, of changes a workbook accepted. */
function told(book: string, entries: Accepted[], from?: object) {
  const message: LogMessage = { book, accepted: entries };
  // BroadcastChannel sends only to listeners in this origin.
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  listenToLogs().postMessage(message);
  tell(book, entries, from);
  listChanged();
}

/** Tells the watchers of the list here and in the device's other pages that it changed. */
export function listChanged(): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin
  listenToList().postMessage(null);
  for (const watcher of watchers) watcher();
}

/** Calls `listener` when the list of workbooks may have changed, here or in another page. */
export function watchList(listener: () => void): () => void {
  listenToList();
  watchers.add(listener);
  return () => {
    watchers.delete(listener);
  };
}

/** Lets go of the channels between pages: a test's page that drops its database. */
export function closeChannels(): void {
  logChannel?.close();
  listChannel?.close();
  logChannel = undefined;
  listChannel = undefined;
}

/** A content to fold, from JSON or a binary checkpoint. */
type Fold = {
  of: string;
  json?: string;
  delta?: CheckpointDelta;
  assets?: CanvasAsset[] | undefined;
  named?: string[] | undefined;
  history?: unknown[] | undefined;
  version?: { json: string; assets?: CanvasAsset[] | undefined } | undefined;
};

export class LocalSession implements WorkbookLog {
  readonly id: string;
  readonly assets: BackendAssets;
  #follows = new Set<Follower>();
  /** The log this workbook follows, if any (CHANGE-BACKEND-003). */
  #up: Upstream | undefined;
  #unfollowUp: (() => void) | undefined;
  /** Writes of the upstream's changes, one after another. */
  #taking: Promise<unknown> = Promise.resolve();
  /** The upstream pull of a workbook the device has, while it opens from the device's copy. */
  #pulling: Promise<void> | undefined;

  /** `upstream`: the log elsewhere this device keeps a copy of, if any (CHANGE-BACKEND-003). */
  constructor(id: string, upstream?: Upstream) {
    this.id = id;
    this.#up = upstream;
    this.assets = {
      // Kept here first: an upstream that lacks the workbook yet, or fails, gets the bytes when
      // the workbook is seeded or a change naming them is committed.
      put: async (bytes) => {
        const asset = await sha256(bytes);
        await putAsset(this.id, asset, bytes);
        await this.#up?.assets.put(bytes).catch(() => undefined);
        return asset;
      },
      get: async (asset) => {
        const kept = await getAsset(this.id, asset);
        if (kept || !this.#up) return kept;
        const bytes = await this.#up.assets.get(asset).catch(() => undefined);
        if (bytes) await putAsset(this.id, asset, bytes);
        return bytes;
      },
      has: (ids) => hasAssets(this.id, ids),
    };
  }

  async #record(): Promise<BookRecord | DeletedBook | undefined> {
    return run(
      'readonly',
      (tx) => {
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        return () => req.result;
      },
      [WORKBOOKS],
    );
  }

  async open() {
    if (this.#up) {
      const local = await this.#record();
      // A copy on the device opens at once; the upstream's changes come after.
      if (isBook(local)) this.#pulling = this.#pull(this.#up, local).catch(() => undefined);
      else await this.#pull(this.#up, local);
    }
    await load({ engines: ['book'] });
    const read = await run(
      'readonly',
      (tx) => {
        let record: BookRecord | undefined;
        let after: IDBRequest<LogRecord[]> | undefined;
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        req.onsuccess = () => {
          if (!isBook(req.result)) return;
          record = req.result;
          const at = record.contents.book ?? 0;
          if (at < record.revision) after = tx.objectStore(LOGS).getAll(logAfter(this.id, at));
        };
        return () => ({ record, after: after?.result });
      },
      [WORKBOOKS, LOGS],
    );
    const record = read.record;
    if (!record) throw new Error('There is no such workbook.');
    const bookRevision = record.contents.book ?? 0;
    let changes: Accepted[];
    if (bookRevision >= record.revision) changes = [];
    else if (read.after?.[0]?.revision === bookRevision + 1) changes = read.after.map(entryOf);
    else {
      const fromUp = await this.#up?.changesAfter(bookRevision);
      if (!fromUp) throw new Error('The workbook’s book is behind its log.');
      changes = fromUp;
    }
    return {
      revision: Math.max(changes.at(-1)?.revision ?? 0, record.revision),
      book: record.book,
      bookRevision,
      changes,
    };
  }

  /** An engine's checkpoint record, its chunks, and the revision its content is at. */
  async #read(of: string) {
    const owner = contentKey(this.id, of);
    const read = await run(
      'readonly',
      (tx) => {
        const book: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
        const cp: IDBRequest<CheckpointRecord | undefined> = tx.objectStore(CHECKPOINTS).get(owner);
        const chunks: IDBRequest<ChunkRecord[]> = tx
          .objectStore(CHUNKS)
          .index(BY_OWNER)
          .getAll(IDBKeyRange.only(owner));
        return () => ({ book: book.result, cp: cp.result, chunks: chunks.result });
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS],
    );
    if (!read.cp || !isBook(read.book)) return undefined;
    const delta: CheckpointDelta | undefined = read.cp.manifest && {
      manifest: read.cp.manifest,
      dirty: new Map(read.chunks.map((c) => [c.key, c.data])),
      deleted: [],
    };
    return { cp: read.cp, delta, revision: read.book.contents[of] ?? read.cp.revision };
  }

  /**
   * `WorkbookLog.content`: a binary checkpoint (manifest and chunks) with no JSON (`json` is ''),
   * and the assets it names; or the content's JSON. A checkpoint whose assets are not known (an
   * upstream's) is given with its JSON, which names them.
   */
  async content(of: string): ReturnType<WorkbookLog['content']> {
    const read = await this.#read(of);
    if (!read) return undefined;
    const { cp, delta, revision } = read;
    const shared = {
      revision,
      ...(cp.assets && { assets: cp.assets }),
      ...(cp.history?.length && { history: cp.history }),
    };
    if (!delta) return { ...shared, json: cp.json ?? '' };
    const known = cp.assetIds || cp.engine === 'canvas' || cp.engine === 'slides';
    return known
      ? { ...shared, json: '', checkpoint: delta, ...(cp.assetIds && { named: cp.assetIds }) }
      : { ...shared, json: await checkpointJson(cp.engine, delta), checkpoint: delta };
  }

  async commit(
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[] = [],
  ): Promise<CommitResult> {
    const up = this.#up;
    if (up) return this.#commitUp(up, revision, changes, notes);
    await load({ engines: ['book'] });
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
    let removed = false;
    const result = await new Promise<CommitResult>((resolve, reject) => {
      void run(
        'readwrite',
        (tx) => {
          const fail = failed(tx, reject);
          const workbooks = tx.objectStore(WORKBOOKS);
          let answer: CommitResult | undefined;
          const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
            bookKey(this.id),
          );
          req.onsuccess = () => {
            const record = req.result;
            if (!isBook(record)) return fail(new Error('Open the workbook before changing it.'));
            if (record.revision !== revision) {
              const after: IDBRequest<LogRecord[]> = tx
                .objectStore(LOGS)
                .getAll(logAfter(this.id, revision));
              after.onsuccess = () => {
                answer =
                  after.result[0]?.revision === revision + 1
                    ? { behind: after.result.map(entryOf) }
                    : { folded: true };
              };
              return;
            }
            try {
              removed = writeEntries(tx, this.id, record, entries);
              answer = { accepted: revision + 1 };
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              tx.abort();
              resolve({ refused: { part: 0, code: 'refused', message } });
            }
          };
          return () => answer;
        },
        [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
        { durability: 'strict' },
      ).then((answer) => {
        if (answer) resolve(answer);
      }, reject);
    });
    if ('accepted' in result) {
      told(this.id, entries, this);
      if (removed) await pruneAssets(this.id).catch(() => undefined);
    }
    return result;
  }

  async changesAfter(revision: number): Promise<Accepted[] | undefined> {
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
    const record = await this.#record();
    const recent = new Set(isBook(record) ? record.recent : []);
    return new Set(ids.filter((id) => recent.has(id)));
  }

  follow(listener: (accepted: readonly Accepted[]) => void): () => void {
    listenToLogs();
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

  /** `WorkbookLog.fold`: JSON contents (a binary checkpoint beside the JSON is kept instead). */
  async fold(revision: number, contents: Content[]): Promise<void> {
    await this.#fold(
      revision,
      contents.map((c) => {
        const delta = deltaOf(c.checkpoint);
        return {
          of: c.of,
          ...(delta ? { delta, named: namedAssets(c.json) } : { json: c.json }),
          assets: c.assets,
          history: c.history,
          version: c.version ? { json: c.json, assets: c.assets } : undefined,
        };
      }),
    );
  }

  /** `WorkbookLog.foldCheckpoints`: binary checkpoints, their chunks kept apart. */
  async foldCheckpoints(revision: number, contents: CheckpointContent[]): Promise<void> {
    await this.#fold(
      revision,
      contents.map((c) => ({
        of: c.of,
        delta: c.checkpoint,
        assets: c.assets,
        named: c.named,
        history: c.history,
        version: c.version,
      })),
    );
  }

  /**
   * Folds the changes up to `revision` into engines' contents in one transaction (CHANGE-LOG-006):
   * each content the log has later is left; its Show Changes are those given, or those it had and
   * those of the changes folded in; a version is kept when asked. The log is trimmed after.
   */
  async #fold(revision: number, items: Fold[]): Promise<void> {
    const now = Date.now();
    await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const checkpoints = tx.objectStore(CHECKPOINTS);
        const logs = tx.objectStore(LOGS);
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        req.onsuccess = () => {
          const record = req.result;
          if (!isBook(record) || revision > record.revision) return;
          const wanted = items.flatMap((item) => {
            const engine = engineOf(record.book, item.of);
            return engine && (record.contents[item.of] ?? 0) < revision ? [{ item, engine }] : [];
          });
          let pending = wanted.length;
          for (const { item, engine } of wanted) {
            const owner = contentKey(this.id, item.of);
            const from = record.contents[item.of] ?? 0;
            const prevReq: IDBRequest<CheckpointRecord | undefined> = checkpoints.get(owner);
            const logReq: IDBRequest<LogRecord[]> | undefined = item.history
              ? undefined
              : logs.getAll(
                  IDBKeyRange.bound(logKey(this.id, from + 1), logKey(this.id, revision)),
                );
            // Requests complete in order: the last one's answer comes with the other's.
            (logReq ?? prevReq).onsuccess = () => {
              const prev = prevReq.result;
              const history = (
                item.history ?? [
                  ...(prev?.history ?? []),
                  ...historyOf(logReq?.result ?? [], item.of),
                ]
              ).slice(-HISTORY);
              const assets = item.assets ?? prev?.assets;
              checkpoints.put({
                id: owner,
                book: this.id,
                engine,
                revision,
                ...(item.delta
                  ? { manifest: item.delta.manifest, ...(item.named && { assetIds: item.named }) }
                  : { json: item.json ?? '' }),
                ...(assets && { assets }),
                ...(history.length && { history }),
                updatedAt: now,
              } satisfies CheckpointRecord);
              writeChunks(
                tx.objectStore(CHUNKS),
                owner,
                this.id,
                item.delta,
                !item.delta || !prev?.manifest,
              );
              record.contents[item.of] = revision;
              if (item.version) {
                saveVersionInTx(
                  tx.objectStore(VERSIONS),
                  owner,
                  this.id,
                  item.version.json,
                  now,
                  item.version.assets,
                );
              }
              if (--pending) return;
              record.updatedAt = now;
              workbooks.put(record);
              trim(logs, workbooks, record, now);
            };
          }
        };
        return () => undefined;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
    );
  }

  /** `WorkbookLog.versions`: the versions kept of an engine's content, newest first. */
  async versions(of: string): Promise<Version[]> {
    const records = await run(
      'readonly',
      (tx) => {
        const req: IDBRequest<VersionRecord[]> = tx
          .objectStore(VERSIONS)
          .index(BY_OWNER)
          .getAll(IDBKeyRange.only(contentKey(this.id, of)));
        return () => req.result;
      },
      [VERSIONS],
    );
    return toVersions(records);
  }

  /** `WorkbookLog.saveVersion`: keeps a version of an engine's content now, unless it is the
   * newest's; answers the versions. */
  async saveVersion(of: string, content: { json: string; assets?: CanvasAsset[] }) {
    return run(
      'readwrite',
      (tx) => {
        let versions: Version[] = [];
        saveVersionInTx(
          tx.objectStore(VERSIONS),
          contentKey(this.id, of),
          this.id,
          content.json,
          Date.now(),
          content.assets,
          (kept) => {
            versions = kept;
          },
        );
        return () => versions;
      },
      [VERSIONS],
    );
  }

  async [Symbol.asyncDispose]() {
    for (const follower of this.#follows) followers.get(this.id)?.delete(follower);
    this.#follows.clear();
    this.#unfollowUp?.();
    this.#unfollowUp = undefined;
    try {
      await this.#up?.[Symbol.asyncDispose]();
    } catch {
      // The upstream is let go of anyway.
    }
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
    await load({ engines: ['book'] });
    if (after) await this.#take(up, after);
    else {
      const snapshot = await up.snapshot();
      if (snapshot) await this.#write(up, snapshot);
      else if (!record || !(await this.#seed(up, record)))
        throw new Error('There is no such workbook.');
    }
    this.#unfollowUp ??= up.follow((accepted) => {
      void this.#take(up, accepted).catch(() => undefined);
    });
  }

  /** Sends `up` the bytes of the assets `named` lists that it lacks. */
  async #sendAssets(up: Upstream, named: readonly string[]): Promise<void> {
    if (!named.length) return;
    const have = await up.assets.has(named);
    await each(
      named.filter((asset) => !have.has(asset)),
      async (asset) => {
        const bytes = await getAsset(this.id, asset);
        if (bytes) await up.assets.put(bytes);
      },
    );
  }

  /** Fetches the bytes of the assets `named` lists that the device lacks, in the background. */
  #fetchAssets(up: Upstream, named: readonly string[]): void {
    if (!named.length) return;
    void (async () => {
      const have = await hasAssets(this.id, named);
      await each(
        named.filter((asset) => !have.has(asset)),
        async (asset) => {
          const bytes = await up.assets.get(asset).catch(() => undefined);
          if (bytes) await putAsset(this.id, asset, bytes);
        },
      );
    })().catch(() => undefined);
  }

  /**
   * Starts the upstream's log from the device's workbook; false when it has one already. The
   * bytes of the assets it names are sent before, for an upstream that checks them, and after,
   * for one that keeps no bytes for a workbook it lacks.
   */
  async #seed(up: Upstream, record: BookRecord): Promise<boolean> {
    const { snapshot, named } = await this.#snapshot(record);
    await this.#sendAssets(up, named).catch(() => undefined);
    if (!(await up.seed(snapshot))) return false;
    await this.#sendAssets(up, named).catch(() => undefined);
    return true;
  }

  /** The device's workbook as a snapshot, each content as JSON, and the assets it names. */
  async #snapshot(record: BookRecord): Promise<{ snapshot: Snapshot; named: string[] }> {
    const contents: Snapshot['contents'] = [];
    const named = new Set<string>();
    for (const of of engines(record.book)) {
      if (of === 'book') continue;
      const read = await this.#read(of);
      if (!read) continue;
      const { cp, delta, revision } = read;
      const json = cp.json ?? (delta ? await checkpointJson(cp.engine, delta) : '');
      for (const id of cp.assetIds ?? []) named.add(id);
      contents.push({
        of,
        json,
        revision,
        ...(cp.assets && { assets: cp.assets }),
        ...(cp.history?.length && { history: cp.history }),
      });
    }
    const from = Math.min(record.revision, ...contents.map((c) => c.revision));
    const changes = (await this.changesAfter(from)) ?? [];
    for (const id of collectAssets(contents, changes)) named.add(id);
    return {
      snapshot: {
        revision: record.revision,
        book: record.book,
        bookRevision: record.revision,
        contents,
        changes,
      },
      named: [...named],
    };
  }

  /** Writes the workbook as `snapshot` gives it, in place of any the device has: a workbook
   * created on the device, or the upstream's. */
  write(snapshot: Snapshot): Promise<void> {
    return this.#write(undefined, snapshot);
  }

  async #write(up: Upstream | undefined, snapshot: Snapshot): Promise<void> {
    await load({ engines: ['book'] });
    if (up) this.#fetchAssets(up, collectAssets(snapshot.contents, snapshot.changes));
    using latest = Book.from(snapshot.book);
    for (const { revision: at, change } of snapshot.changes)
      if (at > snapshot.bookRevision)
        for (const part of change.parts) if (part.kind === 'book') latest.apply(part.ops);
    const book = latest.value;
    const revision = Math.max(snapshot.revision, snapshot.changes.at(-1)?.revision ?? 0);
    const contents: Record<string, number> = { book: revision };
    for (const c of snapshot.contents) contents[c.of] = c.revision;
    const now = Date.now();
    await run(
      'readwrite',
      (tx) => {
        const workbooks = tx.objectStore(WORKBOOKS);
        const logs = tx.objectStore(LOGS);
        const was: IDBRequest<BookRecord | DeletedBook | undefined> = workbooks.get(
          bookKey(this.id),
        );
        logs.delete(logRange(this.id));
        deleteByIndex(tx.objectStore(CHECKPOINTS), BY_BOOK, this.id);
        deleteByIndex(tx.objectStore(CHUNKS), BY_BOOK, this.id);
        // Written after the deletes: requests in a transaction run in order.
        deleteByIndex(tx.objectStore(VERSIONS), BY_BOOK, this.id, () => {
          const before = isBook(was.result) ? was.result : undefined;
          workbooks.put({
            id: bookKey(this.id),
            kind: 'book-model',
            revision,
            book,
            contents,
            recent: snapshot.changes.map((a) => a.change.id).slice(-RECENT),
            version: VERSION,
            createdAt: before?.createdAt ?? now,
            updatedAt: now,
            lastOpenedAt: before?.lastOpenedAt ?? now,
          } satisfies BookRecord);
          for (const entry of snapshot.changes) {
            logs.put({
              ...entry,
              id: logKey(this.id, entry.revision),
              book: this.id,
              kind: 'log',
              at: now,
            } satisfies LogRecord);
          }
          const created = new Map(
            snapshot.contents.map((c) => [c.of, { content: c, revision: c.revision }]),
          );
          syncContents(tx, this.id, undefined, book, created, now);
        });
        return () => undefined;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
      { durability: 'relaxed' },
    );
    listChanged();
  }

  /**
   * Keeps changes the upstream accepted in the device's log, one write after another, and
   * tells this page's copies and the device's other pages; `from`, the session whose commit
   * they answer, is not told. A gap is filled from the upstream first.
   */
  #take(up: Upstream, entries: readonly Accepted[], from?: object): Promise<void> {
    const taking = this.#taking.then(async () => {
      if (!(await this.#keep(up, entries, from))) {
        const record = await this.#record();
        const after = isBook(record) && (await up.changesAfter(record.revision));
        if (after) await this.#keep(up, after, from);
      }
    });
    this.#taking = taking.catch(() => undefined);
    return taking;
  }

  /** Writes the upstream's changes after the device's revision; false when they do not follow. */
  async #keep(up: Upstream, entries: readonly Accepted[], from?: object): Promise<boolean> {
    this.#fetchAssets(up, collectAssets([], entries));
    let kept: Accepted[] = [];
    let follows = true;
    let removed = false;
    await run(
      'readwrite',
      (tx) => {
        const req: IDBRequest<BookRecord | DeletedBook | undefined> = tx
          .objectStore(WORKBOOKS)
          .get(bookKey(this.id));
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
          removed = writeEntries(tx, this.id, record, fresh);
          kept = fresh;
        };
        return () => undefined;
      },
      [WORKBOOKS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS],
      { durability: 'relaxed' },
    );
    if (kept.length) {
      told(this.id, kept, from);
      if (removed) await pruneAssets(this.id).catch(() => undefined);
    }
    return follows;
  }

  /** A commit the upstream answers: after any pull of the workbook, with the bytes of the assets
   * the changes name sent first. */
  async #commitUp(
    up: Upstream,
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[],
  ): Promise<CommitResult> {
    if (this.#pulling) await this.#pulling;
    await this.#sendAssets(
      up,
      collectAssets(
        [],
        changes.map((change, i) => ({ change, created: notes[i]?.created })),
      ),
    );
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
