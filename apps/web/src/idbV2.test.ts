import { bodyParagraphs, Document } from '@usual-office/core';
import type { Accepted, CommitResult } from '@usual-office/core/backend';
import { Canvas } from '@usual-office/core/canvas';
import { Sheets } from '@usual-office/core/sheets';
import { Deck } from '@usual-office/core/slides';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { CanvasBook } from './canvas/shell/canvasBook.ts';
import { DocumentBook } from './doc/DocumentBook.ts';
import { shouldReloadOnSaveNotice } from './file/FilePage.tsx';
import type { RemoteBackend, Snapshot, Upstream } from '@usual-office/core/backend';
import { configure, sessionOptions, withLocalCache } from '@usual-office/session';
import { SheetBook } from './sheet/SheetBook.ts';
import { SlidesBook } from './slides/slidesBook.ts';
import {
  addCanvas,
  addSlides,
  createSheetWorkbook,
  createWorkbook,
  deleteWorkbook,
  listBookFiles,
  listFiles,
  readFile,
  sheetsId,
  storeAsset,
} from '@usual-office/session/indexeddb';
import {
  ASSETS,
  CHECKPOINTS,
  CHUNKS,
  LOGS,
  resetDbForTests,
  run,
  TABS,
  VERSIONS,
  WORKBOOKS,
} from '@usual-office/session/indexeddb';
import {
  openLatestDocument,
  openLatestGrids,
  type CheckpointRecord,
} from '@usual-office/session/indexeddb';
import { openAssetBytes, workbookAssets } from '@usual-office/session';
import { OpenWorkbook } from '@usual-office/session';

/** A log elsewhere, for the device's copy to follow: the calls a test does not give answer
 * nothing. */
function upstream(id: string, given: Partial<Upstream>): Upstream {
  return {
    id,
    open: async () => {
      throw new Error('not used');
    },
    content: async () => undefined,
    snapshot: async () => undefined,
    seed: async () => true,
    commit: async () => ({ accepted: 1 }),
    changesAfter: async () => undefined,
    follow: () => () => undefined,
    assets: { has: async () => new Set(), put: async () => '', get: async () => undefined },
    [Symbol.asyncDispose]: async () => undefined,
    ...given,
  };
}

/** Opens `book` from `up` while the test runs: the page's backend keeps a copy of it. */
function following(book: string, up: Upstream): () => void {
  const local = sessionOptions().backend;
  if (!local) throw new Error('no backend');
  const remote: RemoteBackend = {
    list: async () => [],
    create: () => Promise.reject(new Error('not used')),
    delete: async () => undefined,
    open: (id) => (id === book ? up : upstream(id, {})),
  };
  configure({ backend: withLocalCache(remote, local) });
  return () => configure({ backend: local });
}

// ─── Minimal in-memory IndexedDB + BroadcastChannel harness for Node Vitest ───────────────────

type KeyRangeLike = {
  lower?: string;
  upper?: string;
  only?: string;
};

function matchesRange(key: string, query?: unknown): boolean {
  if (query === undefined || query === null) return true;
  if (typeof query === 'string') return key === query;
  const r = query as KeyRangeLike;
  if (r.only !== undefined) return key === r.only;
  if (r.lower !== undefined && key < r.lower) return false;
  if (r.upper !== undefined && key > r.upper) return false;
  return true;
}

class FakeRequest<T = unknown> {
  result!: T;
  error: DOMException | null = null;
  onsuccess: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onupgradeneeded: ((ev: { oldVersion: number }) => void) | null = null;
  private listeners = new Map<string, Set<(ev: unknown) => void>>();

  addEventListener(type: string, fn: (ev: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  emit(type: string, ev: unknown = {}) {
    if (type === 'success') this.onsuccess?.(ev as Event);
    if (type === 'error') this.onerror?.(ev as Event);
    if (type === 'upgradeneeded') this.onupgradeneeded?.(ev as { oldVersion: number });
    for (const fn of this.listeners.get(type) ?? []) fn(ev);
  }
}

class FakeStoreData {
  keyPath: string;
  records = new Map<string, Record<string, unknown>>();
  indexes = new Map<string, string>();

  constructor(keyPath: string) {
    this.keyPath = keyPath;
  }
}

class FakeObjectStore {
  readonly transaction: FakeTransaction;
  private data: FakeStoreData;

  constructor(tx: FakeTransaction, data: FakeStoreData) {
    this.transaction = tx;
    this.data = data;
  }

  createIndex(name: string, keyPath: string) {
    this.data.indexes.set(name, keyPath);
    return {};
  }

  private schedule<T>(fn: () => T): FakeRequest<T> {
    const req = new FakeRequest<T>();
    this.transaction.enqueue(() => {
      req.result = fn();
      req.emit('success');
    });
    return req;
  }

  get(key: string) {
    return this.schedule(() => {
      const value = this.data.records.get(key);
      return value === undefined ? undefined : structuredClone(value);
    });
  }

  getKey(key: string) {
    return this.schedule(() => (this.data.records.has(key) ? key : undefined));
  }

  put(value: Record<string, unknown>) {
    const cloned = structuredClone(value);
    const key = String(cloned[this.data.keyPath]);
    return this.schedule(() => {
      this.data.records.set(key, cloned);
      return key;
    });
  }

  add(value: Record<string, unknown>) {
    return this.put(value);
  }

  delete(query: unknown) {
    return this.schedule(() => {
      if (typeof query === 'string') {
        this.data.records.delete(query);
      } else {
        for (const k of this.data.records.keys()) {
          if (matchesRange(k, query)) this.data.records.delete(k);
        }
      }
      return undefined;
    });
  }

  getAll(query?: unknown, count?: number) {
    return this.schedule(() => {
      const keys = [...this.data.records.keys()].filter((k) => matchesRange(k, query)).toSorted();
      const slice = count === undefined ? keys : keys.slice(0, count);
      return slice.map((k) => structuredClone(this.data.records.get(k)));
    });
  }

  getAllKeys(query?: unknown) {
    return this.schedule(() =>
      [...this.data.records.keys()].filter((k) => matchesRange(k, query)).toSorted(),
    );
  }

  count(query?: unknown) {
    return this.schedule(
      () => [...this.data.records.keys()].filter((k) => matchesRange(k, query)).length,
    );
  }

  index(name: string) {
    const field = this.data.indexes.get(name);
    if (!field) throw new Error(`Missing index ${name}`);
    const matchEntries = (query?: unknown) =>
      [...this.data.records.entries()]
        .filter(([, rec]) => {
          const val = rec[field];
          return typeof val === 'string' && matchesRange(val, query);
        })
        .toSorted(([a], [b]) => a.localeCompare(b));
    return {
      getAll: (query?: unknown) =>
        this.schedule(() => matchEntries(query).map(([, rec]) => structuredClone(rec))),
      getAllKeys: (query?: unknown) => this.schedule(() => matchEntries(query).map(([k]) => k)),
      openKeyCursor: (query?: unknown) => {
        const req = new FakeRequest<{ primaryKey: string; continue(): void } | null>();
        const keys = matchEntries(query).map(([k]) => k);
        let at = 0;
        const step = () => {
          const primaryKey = keys[at++];
          if (primaryKey === undefined) {
            req.result = null;
            req.emit('success');
            return;
          }
          req.result = {
            primaryKey,
            continue: () => {
              this.transaction.enqueue(step);
            },
          };
          req.emit('success');
        };
        this.transaction.enqueue(step);
        return req;
      },
    };
  }
}

class FakeTransaction {
  error: DOMException | null = null;
  private db: FakeDatabase;
  private queue: (() => void)[] = [];
  private listeners = new Map<string, Set<(ev: unknown) => void>>();
  private aborted = false;
  private draining = false;

  constructor(db: FakeDatabase) {
    this.db = db;
    queueMicrotask(() => this.drain());
  }

  enqueue(task: () => void) {
    this.queue.push(task);
    if (!this.draining) queueMicrotask(() => this.drain());
  }

  private drain() {
    if (this.draining) return;
    this.draining = true;
    while (this.queue.length && !this.aborted) {
      const task = this.queue.shift();
      task?.();
    }
    this.draining = false;
    if (!this.queue.length) {
      const event = this.aborted ? 'abort' : 'complete';
      for (const fn of this.listeners.get(event) ?? []) fn({});
    }
  }

  abort() {
    this.aborted = true;
    this.queue = [];
  }

  objectStore(name: string) {
    const store = this.db.stores.get(name);
    if (!store) throw new Error(`Unknown store ${name}`);
    return new FakeObjectStore(this, store);
  }

  addEventListener(type: string, fn: (ev: unknown) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }
}

class FakeDatabase {
  version = 0;
  stores = new Map<string, FakeStoreData>();
  private listeners = new Map<string, Set<() => void>>();

  get objectStoreNames() {
    const names = [...this.stores.keys()];
    return {
      contains: (n: string) => this.stores.has(n),
      [Symbol.iterator]: () => names[Symbol.iterator](),
    };
  }

  createObjectStore(name: string, opts: { keyPath: string }) {
    const data = new FakeStoreData(opts.keyPath);
    this.stores.set(name, data);
    const dummyTx = new FakeTransaction(this);
    return new FakeObjectStore(dummyTx, data);
  }

  deleteObjectStore(name: string) {
    this.stores.delete(name);
  }

  transaction(_stores: string[], _mode?: IDBTransactionMode) {
    return new FakeTransaction(this);
  }

  addEventListener(type: string, fn: () => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(fn);
  }

  close() {}
}

function installFakeBrowserGlobals() {
  const dbs = new Map<string, FakeDatabase>();
  const fakeIDB = {
    open(name: string, version = 1) {
      const req = new FakeRequest<FakeDatabase>();
      queueMicrotask(() => {
        let db = dbs.get(name);
        const oldVersion = db?.version ?? 0;
        if (!db) {
          db = new FakeDatabase();
          dbs.set(name, db);
        }
        req.result = db;
        if (oldVersion < version) {
          db.version = version;
          req.emit('upgradeneeded', { oldVersion });
        }
        req.emit('success');
      });
      return req;
    },
  };
  const fakeKeyRange = {
    only: (only: string): KeyRangeLike => ({ only }),
    bound: (lower: string, upper: string): KeyRangeLike => ({ lower, upper }),
  };
  const channels = new Map<string, Set<FakeBroadcastChannel>>();
  class FakeBroadcastChannel {
    readonly name: string;
    private listeners = new Set<(ev: { data: unknown }) => void>();
    constructor(name: string) {
      this.name = name;
      let set = channels.get(name);
      if (!set) {
        set = new Set();
        channels.set(name, set);
      }
      set.add(this);
    }
    postMessage(data: unknown) {
      for (const peer of channels.get(this.name) ?? []) {
        if (peer === this) continue;
        for (const fn of peer.listeners) fn({ data: structuredClone(data) });
      }
    }
    addEventListener(_type: string, fn: (ev: { data: unknown }) => void) {
      this.listeners.add(fn);
    }
    close() {
      channels.get(this.name)?.delete(this);
    }
  }

  const store = new Map<string, string>();
  const fakeStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 0),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  vi.stubGlobal('localStorage', fakeStorage);
  vi.stubGlobal('indexedDB', fakeIDB);
  vi.stubGlobal('IDBKeyRange', fakeKeyRange);
  vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
}

describe('IndexedDB v2 chunked binary checkpoints & FilePage notice filtering', () => {
  beforeEach(() => {
    resetDbForTests();
    installFakeBrowserGlobals();
  });

  afterEach(() => {
    resetDbForTests();
    vi.unstubAllGlobals();
  });

  test('FilePage ignores content-fold notices and reloads only on structural notices', () => {
    const book = 'book-1';
    expect(
      shouldReloadOnSaveNotice(book, {
        file: 'tab-1',
        book,
        updatedAt: Date.now(),
        content: true,
      }),
    ).toBe(false);
    expect(
      shouldReloadOnSaveNotice(book, {
        file: 'tab-1',
        book,
        updatedAt: Date.now(),
        name: 'Renamed tab',
      }),
    ).toBe(true);
    expect(
      shouldReloadOnSaveNotice(book, {
        file: 'tab-1',
        book,
        updatedAt: Date.now(),
        deleted: true,
      }),
    ).toBe(true);
    expect(
      shouldReloadOnSaveNotice(book, {
        file: 'tab-2',
        book: 'other-book',
        updatedAt: Date.now(),
      }),
    ).toBe(false);
  });

  test('Document folds chunked binary checkpoint, reopens from binary, and deletes cleanly across all stores', async () => {
    using blank = Document.create();
    const created = await createWorkbook(blank.toJson(), 'Spec Report');

    // `tabs` and `workbooks` hold lightweight metadata only (no monolithic content).
    const listed = await listFiles();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.content).toBe('');
    expect(listed[0]?.bookName).toBe('Spec Report');
    const bookFiles = await listBookFiles(created.book);
    expect(bookFiles.map((f) => f.id)).toEqual([created.id]);

    // Open, edit, and fold via binary checkpointDirty().
    const wb1 = await OpenWorkbook.open(created.book);
    const docBook1 = await DocumentBook.open(wb1, created.id);
    if (!docBook1) throw new Error('Expected docBook1');
    const first = bodyParagraphs(docBook1.model.view().blocks)[0];
    if (!first) throw new Error('Expected first paragraph');
    const op = { type: 'insertText' as const, paragraph: first.id, at: 0, text: 'Hello Binary v2' };
    const rev = docBook1.model.apply(op);
    docBook1.edit([op], rev, { at: Date.now(), action: 'Type' });
    await docBook1.flush();
    await docBook1.close();
    await wb1[Symbol.asyncDispose]();

    // Verify `checkpoints` holds binary `manifest` (no `json`) and `chunks` holds dirty block group(s).
    const stored = await run(
      'readonly',
      (tx) => {
        const cp = tx.objectStore(CHECKPOINTS).get(created.id);
        const chunks = tx.objectStore(CHUNKS).getAll();
        return () => ({ cp: cp.result, chunks: chunks.result });
      },
      [CHECKPOINTS, CHUNKS],
    );
    expect(stored.cp?.manifest).toBeInstanceOf(Uint8Array);
    expect(stored.cp?.json).toBeUndefined();
    expect(stored.chunks.length).toBeGreaterThan(0);

    // Reopen in a fresh OpenWorkbook -> hydrates directly from binary checkpoint!
    const wb2 = await OpenWorkbook.open(created.book);
    const opened = await wb2.openDocument(created.id);
    if (!opened) throw new Error('Expected reopened document');
    expect(opened.fromBinary).toBe(true);
    const firstPara = bodyParagraphs(opened.engine.view().blocks)[0];
    expect((firstPara?.runs ?? []).map((r) => r.text).join('')).toBe('Hello Binary v2');
    opened.close();
    opened.engine.free();
    await wb2[Symbol.asyncDispose]();

    // `readFile` still materializes JSON cleanly for export/data-links.
    const materialized = await readFile(created.id);
    expect(materialized?.content).toContain('Hello Binary v2');

    // Delete workbook wipes all stores cleanly.
    await deleteWorkbook(created.book);
    const remaining = await run(
      'readonly',
      (tx) => {
        const tabs = tx.objectStore(TABS).getAll();
        const cps = tx.objectStore(CHECKPOINTS).getAll();
        const chunks = tx.objectStore(CHUNKS).getAll();
        const logs = tx.objectStore(LOGS).getAll();
        const versions = tx.objectStore(VERSIONS).getAll();
        const assets = tx.objectStore(ASSETS).getAll();
        const bookRec = tx.objectStore(WORKBOOKS).get(created.book);
        return () => ({
          tabs: tabs.result,
          cps: cps.result,
          chunks: chunks.result,
          logs: logs.result,
          versions: versions.result,
          assets: assets.result,
          bookRec: bookRec.result,
        });
      },
      [WORKBOOKS, TABS, CHECKPOINTS, CHUNKS, LOGS, VERSIONS, ASSETS],
    );
    expect(remaining.tabs).toHaveLength(0);
    expect(remaining.cps).toHaveLength(0);
    expect(remaining.chunks).toHaveLength(0);
    expect(remaining.logs).toHaveLength(0);
    expect(remaining.versions).toHaveLength(0);
    expect(remaining.assets).toHaveLength(0);
    expect(remaining.bookRec).toEqual({
      id: created.book,
      kind: 'book-model',
      deleted: true,
    });
  });

  test('Sheets folds incremental dirty binary checkpoints and separates versions into `versions` store', async () => {
    using doc = Document.create();
    using grids = Sheets.create();
    const tab = await createSheetWorkbook(doc.toJson(), 'Budget', grids);
    const sheetId = tab.sheet;
    if (!sheetId) throw new Error('Expected sheetId');

    const wb1 = await OpenWorkbook.open(tab.book);
    const loaded1 = await wb1.loadGrids();
    if (!loaded1) throw new Error('Expected loaded1');
    const sheetBook = new SheetBook(wb1, loaded1);

    const env = sheetBook.begin();
    const ops = [{ type: 'setCell' as const, sheet: sheetId, row: 0, col: 0, input: '42' }];
    const before = sheetBook.model.lastChange();
    const emptySummary = { items: [], touched: [], undo: false, restore: false };
    const applied = sheetBook.model.apply(ops, undefined, env.id);
    sheetBook.edit(ops, emptySummary, false, env, applied.reverse, before);
    await sheetBook.flush();

    // First fold auto-saves version 1 into `VERSIONS`. Make a 2nd edit and save an explicit version.
    expect(sheetBook.versions).toHaveLength(1);
    const env2 = sheetBook.begin();
    const ops2 = [{ type: 'setCell' as const, sheet: sheetId, row: 0, col: 1, input: '99' }];
    const before2 = sheetBook.model.lastChange();
    const applied2 = sheetBook.model.apply(ops2, undefined, env2.id);
    sheetBook.edit(ops2, emptySummary, false, env2, applied2.reverse, before2);
    const kept = await sheetBook.keepVersion();
    expect(kept).toBe(true);
    expect(sheetBook.versions).toHaveLength(2);
    sheetBook.dispose();
    await wb1[Symbol.asyncDispose]();

    const inspect = await run(
      'readonly',
      (tx) => {
        const cp = tx.objectStore(CHECKPOINTS).get(sheetsId(tab.book));
        const chunks = tx.objectStore(CHUNKS).getAll();
        const versions = tx.objectStore(VERSIONS).getAll();
        return () => ({ cp: cp.result, chunks: chunks.result, versions: versions.result });
      },
      [CHECKPOINTS, CHUNKS, VERSIONS],
    );
    expect(inspect.cp?.manifest).toBeInstanceOf(Uint8Array);
    expect(inspect.cp?.json).toBeUndefined();
    expect(inspect.chunks.length).toBeGreaterThan(0);
    expect(inspect.versions).toHaveLength(2);

    // Reopen from binary checkpoint -> verifies cell values + versions restored.
    const wb2 = await OpenWorkbook.open(tab.book);
    const loaded2 = await wb2.loadGrids();
    if (!loaded2) throw new Error('Expected loaded2');
    expect(loaded2.fromBinary).toBe(true);
    expect(loaded2.versions).toHaveLength(2);
    const cell = loaded2.model.cells(sheetId).find((c) => c.row === 0 && c.col === 0);
    expect(cell?.input).toBe('42');
    const cell2 = loaded2.model.cells(sheetId).find((c) => c.row === 0 && c.col === 1);
    expect(cell2?.input).toBe('99');
    await wb2[Symbol.asyncDispose]();
  });

  test('Canvas and Slides fold binary checkpoints and reopen cleanly', async () => {
    using doc = Document.create();
    const base = await createWorkbook(doc.toJson(), 'Multi');

    using emptyCanvas = Canvas.create();
    const canvasTab = await addCanvas(base.book, emptyCanvas.toJson({ assetData: false }));
    using emptyDeck = Deck.create();
    const slidesTab = await addSlides(base.book, emptyDeck.toJson({ assetData: false }));

    const wb1 = await OpenWorkbook.open(base.book);
    // Canvas edit + binary fold
    const cb = await CanvasBook.open(wb1, canvasTab.id);
    if (!cb) throw new Error('Expected CanvasBook');
    cb.session.apply([{ type: 'addPage', id: 'p2', name: 'Page 2' }]);
    await cb.flush();
    await cb.close();

    // Slides edit + binary fold
    const sb = await SlidesBook.open(wb1, slidesTab.id);
    if (!sb) throw new Error('Expected SlidesBook');
    const layout = sb.deck.layouts()[0]?.id;
    if (!layout) throw new Error('Expected slide layout');
    sb.apply([{ type: 'addSlide', id: 's-new', layout, at: 1 }]);
    await sb.flush();
    await sb.close();
    await wb1[Symbol.asyncDispose]();

    // Reopen both directly from binary checkpoints!
    const wb2 = await OpenWorkbook.open(base.book);
    const reopenedCanvas = await wb2.openCanvas(canvasTab.id);
    if (!reopenedCanvas) throw new Error('Expected reopenedCanvas');
    expect(reopenedCanvas.fromBinary).toBe(true);
    expect(reopenedCanvas.engine.pages().map((p) => p.name)).toContain('Page 2');
    reopenedCanvas.close();
    reopenedCanvas.engine.free();

    const reopenedSlides = await wb2.openSlides(slidesTab.id);
    if (!reopenedSlides) throw new Error('Expected reopenedSlides');
    expect(reopenedSlides.fromBinary).toBe(true);
    expect(reopenedSlides.engine.summary().slides.some((s) => s.id === 's-new')).toBe(true);
    reopenedSlides.close();
    reopenedSlides.engine.free();
    await wb2[Symbol.asyncDispose]();
  });

  test('Upstream binary checkpoint snapshot writes directly to IDB v2 CHECKPOINTS + CHUNKS and hydrates directly', async () => {
    using srcDoc = Document.create();
    const p0 = bodyParagraphs(srcDoc.view().blocks)[0]?.id;
    if (!p0) throw new Error('expected first paragraph');
    srcDoc.apply({ type: 'insertText', paragraph: p0, at: 0, text: 'Binary DO snapshot' });
    const docDelta = srcDoc.checkpointFull();

    using srcWb = Sheets.create();
    const s0 = srcWb.sheets()[0]?.id;
    if (!s0) throw new Error('expected first sheet');
    srcWb.apply({ type: 'setCell', sheet: s0, row: 0, col: 0, input: '777' });
    const wbDelta = srcWb.checkpointFull();

    const bookId = 'book-bin-upstream';
    const docId = 'tab-doc-1';
    const sheetTabId = 'tab-sheet-1';
    const snap: Snapshot = {
      revision: 3,
      bookRevision: 3,
      book: {
        id: bookId,
        name: 'Binary Upstream Book',
        timezone: 'UTC',
        tabs: [
          { id: docId, kind: 'document', name: 'Doc' },
          { id: sheetTabId, kind: 'sheet', name: 'Sheet1', part: s0 },
        ],
      },
      contents: [
        { of: docId, revision: 3, checkpoint: docDelta },
        { of: 'sheets', revision: 3, checkpoint: wbDelta },
      ],
      changes: [],
    };

    const up = upstream(bookId, {
      snapshot: async () => snap,
      commit: async () => ({ accepted: 4 }),
    });
    const stop = following(bookId, up);
    try {
      const wb = await OpenWorkbook.open(bookId);
      // Verify IDB stored binary manifests + chunks (NOT JSON!).
      const docCp = await run<CheckpointRecord | undefined>(
        'readonly',
        (tx) => {
          const r = tx.objectStore(CHECKPOINTS).get(docId);
          return () => r.result as CheckpointRecord | undefined;
        },
        [CHECKPOINTS],
      );
      expect(docCp?.manifest).toBeInstanceOf(Uint8Array);
      expect(docCp?.json).toBeUndefined();

      // Hydrate directly via binary helpers without checkpointToJson -> fromJson double-hydration.
      const directDoc = await openLatestDocument(docId);
      if (!directDoc) throw new Error('expected directDoc');
      expect(bodyParagraphs(directDoc.model.view().blocks)[0]?.runs?.[0]?.text).toBe(
        'Binary DO snapshot',
      );
      directDoc.model.free();

      const directGrids = await openLatestGrids(bookId);
      if (!directGrids) throw new Error('expected directGrids');
      expect(directGrids.cells(s0)[0]?.input).toBe('777');
      directGrids.free();

      await wb[Symbol.asyncDispose]();
    } finally {
      stop();
    }
  });

  test('Upstream asset uploads run in parallel (bounded concurrency <= 6) and rapid typing batches into 1 DO commit', async () => {
    using doc = Document.create();
    const p0 = bodyParagraphs(doc.view().blocks)[0]?.id;
    if (!p0) throw new Error('expected first paragraph');
    const created = await createWorkbook(doc.toJson(), 'Hosted Batch Test');

    // Minimal valid 1x1 PNG (with unique trailing byte per image so each has a distinct SHA-256).
    const basePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
      0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8,
      0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
      0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    // Store 10 distinct assets locally for this workbook.
    const assetIds: string[] = [];
    for (let i = 0; i < 10; i++) {
      const bytes = new Uint8Array(basePng.length + 1);
      bytes.set(basePng);
      bytes[basePng.length] = i + 1;
      const id = workbookAssets(created.book).put(bytes);
      assetIds.push(id);
      await storeAsset(created.book, id, bytes);
    }

    let inFlight = 0;
    let peakConcurrency = 0;
    const uploaded: string[] = [];
    const commitBatches: number[] = [];
    let nextRev = 1;

    const up = upstream(created.book, {
      commit: async (_rev, changes): Promise<CommitResult> => {
        commitBatches.push(changes.length);
        const start = nextRev;
        nextRev += changes.length;
        return { accepted: start };
      },
      changesAfter: async () => [] as Accepted[],
      assets: {
        has: async () => new Set(),
        put: async (bytes) => {
          inFlight++;
          peakConcurrency = Math.max(peakConcurrency, inFlight);
          await new Promise((r) => setTimeout(r, 15));
          const asset = workbookAssets(created.book).put(bytes);
          uploaded.push(asset);
          inFlight--;
          return asset;
        },
        get: async () => undefined,
      },
    });
    const stop = following(created.book, up);
    try {
      const wb = await OpenWorkbook.open(created.book);
      const docBook = await DocumentBook.open(wb, created.id);
      if (!docBook) throw new Error('expected DocumentBook');

      // 5 consecutive rapid edits with upstream attached -> batched into 1 DO commit RPC!
      for (let i = 0; i < 5; i++) {
        wb.edit([
          {
            kind: 'document',
            tab: created.id,
            ops: [{ type: 'insertText', paragraph: p0, at: i, text: String.fromCharCode(97 + i) }],
          },
        ]);
      }
      // Wait past the 150ms typing batch window.
      await new Promise((r) => setTimeout(r, 220));
      await wb.flush();
      expect(commitBatches).toEqual([5]);

      // Commit a batch referencing all 10 assets -> uploaded in parallel with concurrency <= 6!
      wb.edit(
        assetIds.map((asset, i) => ({
          kind: 'document' as const,
          tab: created.id,
          ops: [
            {
              type: 'insertText' as const,
              paragraph: p0,
              at: 5 + i,
              text: '\uFFFC',
              marks: {
                object: {
                  kind: 'picture' as const,
                  asset,
                  format: 'png' as const,
                  width: 10,
                  height: 10,
                },
              },
            },
          ],
        })),
      );
      await wb.flush();
      expect(uploaded).toHaveLength(10);
      expect(peakConcurrency).toBeGreaterThan(1);
      expect(peakConcurrency).toBeLessThanOrEqual(6);

      // Closing the last open workbook lets its asset bytes go.
      await docBook.close();
      await wb[Symbol.asyncDispose]();
      const firstAsset = assetIds[0];
      if (!firstAsset) throw new Error('expected first asset id');
      expect(openAssetBytes(firstAsset)).toBeUndefined();
    } finally {
      stop();
    }
  });
});
