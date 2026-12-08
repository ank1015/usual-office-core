// The local backend (spec/changes "The backend", decision 0038): a workbook's log of changes
// kept in the device's database, beside the records the rest of the app reads. Each tab's
// record keeps its content at a revision; `<book>/book` keeps the book model, the latest
// revision and the revision each engine's content is at; `<book>/log/<revision>` keeps each
// accepted change. Other pages are told of accepted changes by `BroadcastChannel`.

import { addAsset, namedAssets } from '@usual-office/core';
import type {
  Accepted,
  AssetStore,
  Backend,
  CommitNote,
  CommitResult,
  Content,
  WorkbookSession,
  WorkbookSummary,
} from '@usual-office/core/backend';
import { Book, type BookValue, type Change, type Tab } from '@usual-office/core/book';
import { Access, Workbook } from '@usual-office/core/sheets';

import {
  announce,
  canvasKind,
  deleteWorkbook,
  isDocumentKey,
  keepPictures,
  keepSheetVersion,
  listFiles,
  loadPictureAssets,
  newRecord,
  pictureAssetId,
  pictureAssetRange,
  readStoreRecords,
  readStoredFile,
  sheetsId,
  workbookDocuments,
  type FileRecord,
  type HistoryEntry,
  type SaveNotice,
  type SheetVersion,
  type StoredDocument,
} from '../storage.ts';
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
};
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

const CHANNEL = 'usual-office-workbook-log';
type LogMessage = { book: string; accepted: Accepted[] };
type Follower = { session: object; listener: (accepted: Accepted) => void };
const followers = new Map<string, Set<Follower>>();
let channel: BroadcastChannel | undefined;

function tell(book: string, accepted: Accepted[], from?: object) {
  for (const follower of followers.get(book) ?? [])
    if (follower.session !== from) for (const a of accepted) follower.listener(structuredClone(a));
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
  created: ReadonlyMap<string, string>,
  create = true,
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
      const record: StoredDocument = {
        ...newRecord(value.id, value.name, t.name, created.get(t.id) ?? ''),
        ...fields,
        id: t.id,
        createdAt,
        ...(t.kind === 'sheet' && { kind: 'sheet' as const, sheet: t.sheet }),
        ...((t.kind === 'canvas' || t.kind === 'html') && { kind: t.kind }),
        ...(t.hidden && { hidden: true }),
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
      ...newRecord(value.id, value.name, '', grids),
      id: sheetsId(value.id),
      kind: 'sheets',
      tab: -1,
      createdAt,
    };
    store.put(record);
  } else if (!value.tabs.some((t) => t.kind === 'sheet')) store.delete(sheetsId(value.id));
  return notices;
}

/** Applies the sheets parts of accepted changes to grids, as their authors did. */
export function applySheets(grids: Workbook, changes: readonly Accepted[]): void {
  if (!changes.some((a) => a.change.parts.some((p) => p.kind === 'sheets'))) return;
  const own = grids.swapAccess(Access.accepted());
  try {
    for (const { change } of changes)
      for (const part of change.parts)
        if (part.kind === 'sheets') grids.apply(part.ops, change.time, change.id);
  } finally {
    grids.swapAccess(own).free();
  }
}

export class LocalSession implements WorkbookSession {
  readonly id: string;
  readonly assets: AssetStore;
  #follows = new Set<Follower>();

  constructor(id: string) {
    this.id = id;
    const book = id;
    this.assets = {
      async put(bytes) {
        const asset = addAsset(bytes);
        await run('readwrite', (tx) => {
          tx.objectStore(FILES).put({
            id: pictureAssetId(book, asset),
            kind: 'picture-asset',
            asset,
            bytes: new Blob([bytes as Uint8Array<ArrayBuffer>]),
          });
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
        return record && new Uint8Array(await record.bytes.arrayBuffer());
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
              notices = syncRecords(store, kept.book, records, new Map(), false);
              return;
            }
            const value = bookOf(this.id, records);
            if (!value.tabs.length) throw new Error('There is no such workbook.');
            // The book model checks the workbook's rules.
            using checked = checkedBook(value);
            result = {
              id: bookKey(this.id),
              kind: 'book-model',
              revision: 0,
              book: checked.value,
              contents: {},
            };
            store.put(result);
            notices = syncRecords(store, result.book, records, new Map(), false);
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
    // Reading it folds the grids' queued edits of an earlier version, and loads its pictures.
    const key = contentKey(this.id, of);
    if (!(await readStoredFile(key))) return undefined;
    // The content and the revision it is at, read together: a fold may come between reads.
    const read = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const file: IDBRequest<StoredDocument | undefined> = store.get(key);
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      return () => ({ file: file.result, book: book.result });
    });
    if (!read.file) return undefined;
    const revision = isBook(read.book) ? (read.book.contents[of] ?? 0) : 0;
    return { revision, json: read.file.content };
  }

  /** The grids' record and the revision its content is at, read together. */
  async grids(): Promise<{ revision: number; record: StoredDocument } | undefined> {
    const key = sheetsId(this.id);
    if (!(await readStoredFile(key))) return undefined;
    const read = await run('readonly', (tx) => {
      const store = tx.objectStore(FILES);
      const file: IDBRequest<StoredDocument | undefined> = store.get(key);
      const book: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      return () => ({ file: file.result, book: book.result });
    });
    if (!read.file?.book) return undefined;
    const revision = isBook(read.book) ? (read.book.contents.sheets ?? 0) : 0;
    return { revision, record: read.file };
  }

  async commit(
    revision: number,
    changes: Change[],
    notes: (CommitNote | undefined)[] = [],
  ): Promise<CommitResult> {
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
              const now = Date.now();
              using book = Book.from(record.book);
              const created = new Map<string, string>();
              let structure = false;
              accepted = changes.map((change, i) => {
                const at = revision + 1 + i;
                for (const part of change.parts)
                  if (part.kind === 'book') {
                    book.apply(part.ops);
                    structure = true;
                  }
                const made = notes[i]?.created;
                for (const content of made ?? []) {
                  created.set(content.of, content.json);
                  record.contents[content.of] = at;
                }
                const history = notes[i]?.history;
                const entry: Accepted = {
                  revision: at,
                  change,
                  ...(made?.length && { created: made }),
                  ...(history?.length && { history }),
                };
                store.put({
                  ...entry,
                  id: logKey(this.id, at),
                  kind: 'log',
                  at: now,
                } satisfies LogRecord);
                return entry;
              });
              // The bytes of the pictures the changes bring (CHANGE-ASSET-001).
              keepPictures(
                store,
                this.id,
                JSON.stringify(changes),
                ...[...created.values()].filter((json) => namedAssets(json).length),
              );
              const latest = revision + changes.length;
              record.revision = latest;
              record.book = book.value;
              record.contents.book = latest;
              record.recent = [...(record.recent ?? []), ...changes.map((c) => c.id)].slice(
                -RECENT,
              );
              store.put(record);
              // The grids' history is folded with their content; another tab's is kept at once.
              const history = notes
                .flatMap((n) => n?.history ?? [])
                .filter((h) => h.tab !== 'sheets');
              for (const { tab, entries } of history) {
                const get: IDBRequest<StoredDocument | undefined> = store.get(
                  contentKey(this.id, tab),
                );
                get.onsuccess = () => {
                  const file = get.result;
                  if (!file) return;
                  file.history = [...(entries as HistoryEntry[]), ...(file.history ?? [])].slice(
                    0,
                    100,
                  );
                  file.updatedAt = now;
                  store.put(file);
                };
              }
              if (structure || created.size) {
                const value = book.value;
                readStoreRecords(store, isDocumentKey, (records) => {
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
    if (after[0]?.revision !== revision + 1) return undefined;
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

  follow(listener: (accepted: Accepted) => void): () => void {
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
    for (const { of, json } of contents) {
      if (of === 'book') continue;
      if (of === 'sheets') await this.foldGrids(revision, json);
      else await this.#foldTab(revision, of, json);
    }
  }

  async #foldTab(revision: number, of: string, json: string): Promise<void> {
    await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      const req: IDBRequest<BookRecord | DeletedBook | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        const record = req.result;
        if (!isBook(record) || revision > record.revision) return;
        if ((record.contents[of] ?? 0) >= revision) return;
        const get: IDBRequest<StoredDocument | undefined> = store.get(contentKey(this.id, of));
        get.onsuccess = () => {
          const file = get.result;
          if (!file) return;
          store.put({ ...file, content: json, updatedAt: Date.now() });
          record.contents[of] = revision;
          store.put(record);
        };
      };
      return () => undefined;
    });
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
          // Changes every engine's content has folded, kept a while for pages asleep. Only
          // the book and the grids are kept by the log; documents, canvas and HTML tabs keep
          // their own saves.
          const engines = [
            'book',
            ...(record.book.tabs.some((t) => t.kind === 'sheet') ? ['sheets'] : []),
          ];
          const done = Math.min(...engines.map((e) => record.contents[e] ?? 0));
          const old: IDBRequest<LogRecord[]> = store.getAll(
            IDBKeyRange.bound(logKey(this.id, 0), logKey(this.id, done)),
          );
          old.onsuccess = () => {
            for (const entry of old.result) if (now - entry.at > KEEP_MS) store.delete(entry.id);
          };
        };
      };
      return () => result;
    });
  }

  async [Symbol.asyncDispose]() {
    for (const follower of this.#follows) followers.get(this.id)?.delete(follower);
    this.#follows.clear();
  }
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
  await loadPictureAssets(book);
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
    const created = new Map(contents.map((c) => [c.of, c.json]));
    await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      syncRecords(store, value, [], created);
      store.put({
        id: bookKey(value.id),
        kind: 'book-model',
        revision: 0,
        book: value,
        contents: {},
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
  };
}

/** The tab records of a workbook written again as its book has them: after a closing page's
 * write of a record as it last knew it (`checkpointSave`). */
export async function resyncRecords(book: string): Promise<void> {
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
  store.delete(logRange(book));
  store.put({ id: bookKey(book), kind: 'book-model', deleted: true } satisfies DeletedBook);
}
