// The local backend (spec/changes "The backend", decision 0038): a workbook's log of changes
// kept in the device's database, beside the records the rest of the app reads. Each tab's
// record keeps its content at a revision; `<book>/book` keeps the book model, the latest
// revision and the revision each engine's content is at; `<book>/log/<revision>` keeps each
// accepted change. Other pages are told of accepted changes by `BroadcastChannel`.

import { addAsset } from '@usual-office/core';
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

import {
  announce,
  canvasKind,
  deleteWorkbook,
  isDocumentKey,
  listFiles,
  newRecord,
  pictureAssetId,
  pictureAssetRange,
  readFile,
  readStoreRecords,
  sheetsId,
  workbookDocuments,
  type FileRecord,
  type HistoryEntry,
  type SaveNotice,
  type StoredDocument,
} from '../storage.ts';
import { FILES, run } from './db.ts';

/** `<book>/book`: the book model and the revisions of the log and of each engine's content. */
type BookRecord = {
  id: string;
  kind: 'book-model';
  revision: number;
  book: BookValue;
  /** The revision each engine's content is at (`book`, `sheets` or a tab's ID); 0 if absent. */
  contents: Record<string, number>;
};
/** `<book>/log/<revision>`: one accepted change. No `book` field: lists never see it. */
type LogRecord = Accepted & { id: string; kind: 'log'; at: number };

const bookKey = (book: string) => `${book}/book`;
const logKey = (book: string, revision: number) =>
  `${book}/log/${String(revision).padStart(12, '0')}`;
const logAfter = (book: string, revision: number) =>
  IDBKeyRange.bound(logKey(book, revision + 1), `${book}/log/￿`);
/** Changes are kept this long after every engine has folded them, for pages asleep. */
const KEEP_MS = 10 * 60_000;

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
      ...(t.hidden && { hidden: true }),
    })),
  };
}

function checkedBook(value: BookValue): Book {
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

function failed(tx: IDBTransaction, reject: (error: unknown) => void) {
  return (error: unknown) => {
    reject(error);
    tx.abort();
  };
}

/** Writes each tab record as the book has it: name, place, group, colour, hidden state; adds
 * the records of tabs it added and deletes those of tabs it removed. Answers the notices. */
function syncRecords(
  store: IDBObjectStore,
  value: BookValue,
  records: StoredDocument[],
  created: ReadonlyMap<string, string>,
  revision: number,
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
      !!was.hidden === !!t.hidden;
    if (same) continue;
    const record: StoredDocument = { ...was, ...fields, hidden: !!t.hidden, updatedAt: now };
    if (!t.hidden) delete record.hidden;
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
  if (created.has('sheets')) {
    const grids: StoredDocument = {
      ...newRecord(value.id, value.name, '', created.get('sheets') ?? ''),
      id: sheetsId(value.id),
      kind: 'sheets',
      tab: -1,
      createdAt,
    };
    store.put(grids);
  }
  void revision;
  return notices;
}

class LocalSession implements WorkbookSession {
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

  /** The book record, made from the tab records the first time (CHANGE-LOG-009). */
  async #record(): Promise<BookRecord> {
    let failure: unknown;
    const record = await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      let result: BookRecord | undefined;
      const req: IDBRequest<BookRecord | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        if (req.result) {
          result = req.result;
          return;
        }
        readStoreRecords(store, isDocumentKey, (records) => {
          try {
            const value = bookOf(this.id, records);
            if (!value.tabs.length) throw new Error('There is no such workbook.');
            // The book model checks the workbook's rules. Records an earlier version left with
            // a group split apart open without their groups rather than not at all.
            using checked = checkedBook(value);
            result = {
              id: bookKey(this.id),
              kind: 'book-model',
              revision: 0,
              book: checked.value,
              contents: {},
            };
            store.put(result);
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
    if (!record) throw new Error('There is no such workbook.');
    return record;
  }

  async open() {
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
    const file = await readFile(contentKey(this.id, of));
    if (!file) return undefined;
    const record = await this.#record();
    return { revision: record.contents[of] ?? 0, json: file.content };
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
          const req: IDBRequest<BookRecord | undefined> = store.get(bookKey(this.id));
          req.onsuccess = () => {
            const record = req.result;
            if (!record) return fail(new Error('Open the workbook before changing it.'));
            if (record.revision !== revision) {
              const after: IDBRequest<LogRecord[]> = store.getAll(logAfter(this.id, revision));
              after.onsuccess = () => {
                const first = after.result[0];
                answer =
                  first?.revision === revision + 1
                    ? {
                        behind: after.result.map(({ revision: r, change, created }) => ({
                          revision: r,
                          change,
                          ...(created && { created }),
                        })),
                      }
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
                const entry: Accepted = {
                  revision: at,
                  change,
                  ...(made?.length && { created: made }),
                };
                store.put({
                  ...entry,
                  id: logKey(this.id, at),
                  kind: 'log',
                  at: now,
                } satisfies LogRecord);
                return entry;
              });
              const latest = revision + changes.length;
              record.revision = latest;
              record.book = book.value;
              record.contents.book = latest;
              store.put(record);
              const history = notes.flatMap((n) => n?.history ?? []);
              for (const { tab, entries } of history) {
                const key = contentKey(this.id, tab);
                const get: IDBRequest<StoredDocument | undefined> = store.get(key);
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
                    notices = syncRecords(store, value, records, created, latest);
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
      const book: IDBRequest<BookRecord | undefined> = store.get(bookKey(this.id));
      return () => ({ after: log.result, latest: book.result?.revision ?? 0 });
    });
    if (revision >= latest) return [];
    if (after[0]?.revision !== revision + 1) return undefined;
    return after.map(({ revision: r, change, created }) => ({
      revision: r,
      change,
      ...(created && { created }),
    }));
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
    await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      const req: IDBRequest<BookRecord | undefined> = store.get(bookKey(this.id));
      req.onsuccess = () => {
        const record = req.result;
        if (!record || revision > record.revision) return;
        const now = Date.now();
        for (const { of, json } of contents) {
          if (of === 'book' || (record.contents[of] ?? 0) >= revision) continue;
          const get: IDBRequest<StoredDocument | undefined> = store.get(contentKey(this.id, of));
          get.onsuccess = () => {
            const file = get.result;
            if (!file) return;
            store.put({ ...file, content: json, updatedAt: now });
          };
          record.contents[of] = revision;
        }
        store.put(record);
        // Changes every engine's content has folded, kept a while for pages asleep.
        const engines = [
          'book',
          ...record.book.tabs.filter((t) => t.kind !== 'sheet').map((t) => t.id),
          ...(record.book.tabs.some((t) => t.kind === 'sheet') ? ['sheets'] : []),
        ];
        const folded = Math.min(...engines.map((e) => record.contents[e] ?? 0));
        const old: IDBRequest<LogRecord[]> = store.getAll(
          IDBKeyRange.bound(logKey(this.id, 0), logKey(this.id, folded)),
        );
        old.onsuccess = () => {
          for (const entry of old.result) if (now - entry.at > KEEP_MS) store.delete(entry.id);
        };
      };
      return () => undefined;
    });
  }

  async [Symbol.asyncDispose]() {
    for (const follower of this.#follows) followers.get(this.id)?.delete(follower);
    this.#follows.clear();
  }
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
      syncRecords(store, value, [], created, 0);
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
    await run('readwrite', (tx) => {
      const store = tx.objectStore(FILES);
      store.delete(bookKey(id));
      store.delete(IDBKeyRange.bound(`${id}/log/`, `${id}/log/￿`));
      return () => undefined;
    });
  }

  session(id: string): WorkbookSession {
    return new LocalSession(id);
  }
}
