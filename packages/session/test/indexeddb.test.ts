// The IndexedDB backend beyond the backend contract (`backends.test.ts`): a session over it that
// folds binary checkpoints and recovers kept changes, asset bytes kept and let go, the list
// watched from another page, databases of two names kept apart on one page, and the upgrade
// from the database the app shipped (v2).

import { afterEach, expect, test, vi } from 'vitest';

import { Document } from '@usual-office/core/docs';
import { Canvas } from '@usual-office/core/canvas';
import { Deck } from '@usual-office/core/slides';
import type { Backend, RemoteBackend, Upstream } from '@usual-office/core/backend';
import type { BookValue, Change } from '@usual-office/core/book';
import { Sheets } from '@usual-office/core/sheets';

import { withLocalCache } from '../src/cache.ts';
import { indexedDbBackend, type IndexedDbOptions } from '../src/indexeddb/backend.ts';
import { DB_VERSION, upgrade } from '../src/indexeddb/db.ts';
import { pageKeep } from '../src/indexeddb/pageKeep.ts';
import { memoryBackend } from '../src/memory.ts';
import { openWorkbook } from '../src/session.ts';
import { installFakeIndexedDb, resetFakeIndexedDb } from './fakeIndexedDb.ts';
import { fakeLocks, fakeStorage } from './fakeLocks.ts';

/** The backends a test made, closed after it. */
const made: { close(): void }[] = [];
afterEach(() => {
  for (const backend of made.splice(0)) backend.close();
  resetFakeIndexedDb();
});

/** A backend closed after the test. */
const backendOf = (options: IndexedDbOptions) => {
  const backend = indexedDbBackend(options);
  made.push(backend);
  return backend;
};

const NAME = 'usual-office-documents';
const ana = { id: 'u1', kind: 'person', name: 'Ana' } as const;
const ben = { id: 'u2', kind: 'person', name: 'Ben' } as const;

/** A workbook of one document tab per ID given (tab IDs are unique across workbooks). */
function workbook(id: string, ...tabs: string[]) {
  using doc = Document.create();
  doc.apply({ type: 'setDoc', paragraphs: [{ id: 'p1', style: 'Normal', runs: [] }] });
  const json = doc.toJson();
  const book: BookValue = {
    id,
    name: 'Notes',
    timezone: 'UTC',
    tabs: tabs.map((tab) => ({ id: tab, kind: 'document', name: tab })),
  };
  return { book, contents: tabs.map((of) => ({ of, json })) };
}

const fresh = () => {
  installFakeIndexedDb();
  return backendOf({ name: NAME });
};

const text = (doc: Document | undefined) =>
  (
    JSON.parse(doc?.toJson() ?? '{}') as { doc: { blocks: { runs?: { text: string }[] }[] } }
  ).doc.blocks.map((b) => (b.runs ?? []).map((r) => r.text).join(''));

const change = (id: string, parts: Change['parts']): Change => ({
  id,
  author: ben,
  time: { unixMs: 1_765_190_400_000, utcOffsetMinutes: 0 },
  parts,
});

test('[CHANGE-LOG-006] [CHANGE-LOG-011] a lazy session folds a binary checkpoint with its history, opens from it again, and recovers a closed page’s change', async () => {
  const backend = fresh();
  const { book, contents } = workbook('w1', 'd1');
  await backend.create(book, contents);
  const storage = fakeStorage();
  const locks = fakeLocks();

  const a = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    lazy: true,
    keep: pageKeep({ storage, locks, page: 'a' }),
  });
  expect(a.has('d1')).toBe(false);
  expect(a.foldsCheckpoints).toBe(true);
  const opened = await a.open<Document>('d1');
  if (!opened) throw new Error('d1 did not open');
  const history = [{ action: 'Type', author: 'Ana' }];
  a.edit(a.change().document('d1', { type: 'insertText', paragraph: 'p1', at: 0, text: 'Hello' }), {
    note: { history: [{ tab: 'd1', entries: history }] },
  });
  expect(storage.length).toBe(1);
  await a.flush();
  // Accepted, it is no longer kept.
  expect(storage.length).toBe(0);
  const doc = opened.engine;
  expect(
    await a.fold([{ of: 'd1', checkpoint: doc.checkpointFull(), named: doc.assetIds(), history }]),
  ).toBe(true);
  opened.close();
  doc.free();
  await a.close();

  // The log gives the checkpoint without JSON, with the assets it names and its history.
  {
    await using log = backend.open('w1');
    const content = await log.content('d1');
    expect(content).toMatchObject({ revision: 1, json: '', named: [], history });
    expect(content?.checkpoint).toBeDefined();
  }

  // Opened again, the tab comes from the checkpoint, with no change to apply after it.
  {
    await using b = await openWorkbook({ backend, id: 'w1', author: ana, lazy: true });
    const again = await b.open<Document>('d1');
    expect(again).toMatchObject({ fromCheckpoint: true, history, applied: 0 });
    expect(text(again?.engine)).toEqual(['Hello']);
    again?.close();
    again?.engine.free();
  }

  // A page closed before its commit was answered left a change; the next page commits it.
  const gone = pageKeep({ storage, locks, page: 'gone' });
  gone.keep(
    'w1',
    change('kept-1', [
      {
        kind: 'document',
        tab: 'd1',
        ops: [{ type: 'insertText', paragraph: 'p1', at: 5, text: ' world' }],
      },
    ]),
  );
  locks.drop('usual-office-page/gone');
  await using c = await openWorkbook({
    backend,
    id: 'w1',
    author: ana,
    lazy: true,
    keep: pageKeep({ storage, locks, page: 'c' }),
  });
  await c.recover();
  await c.flush();
  expect(storage.length).toBe(0);
  await using log = backend.open('w1');
  expect((await log.changesAfter(1))?.map((x) => x.change.id)).toEqual(['kept-1']);
  const shown = await c.open<Document>('d1');
  expect(text(shown?.engine)).toEqual(['Hello world']);
  shown?.close();
  shown?.engine.free();
});

test('[CHANGE-LOG-006] the grids, a canvas and a deck fold binary checkpoints and open from them again; the grids keep their versions', async () => {
  const backend = fresh();
  using grids = Sheets.create();
  const sheet = grids.sheets()[0]?.id ?? '';
  using canvas = Canvas.create();
  using deck = Deck.create();
  const { book, contents } = workbook('w2', 'd2');
  book.tabs.push(
    { id: 'g1', kind: 'sheet', name: 'Sheet1', part: sheet },
    { id: 'c1', kind: 'canvas', name: 'Canvas' },
    { id: 'k1', kind: 'slides', name: 'Slides' },
  );
  await backend.create(book, [
    ...contents,
    { of: 'sheets', json: grids.toJson() },
    { of: 'c1', json: canvas.toJson() },
    { of: 'k1', json: deck.toJson() },
  ]);

  {
    await using a = await openWorkbook({ backend, id: 'w2', author: ana, lazy: true });
    expect(a.keepsVersions).toBe(true);
    const g = await a.open<Sheets>('sheets');
    const c = await a.open<Canvas>('c1');
    const k = await a.open<Deck>('k1');
    if (!g || !c || !k) throw new Error('A tab did not open');
    const layout = k.engine.layouts()[0]?.id ?? '';
    a.edit(
      a
        .change()
        .sheets({ type: 'setCell', sheet, row: 0, col: 0, input: '42' })
        .canvas('c1', { type: 'addPage', id: 'p2', name: 'Page 2' })
        .slides('k1', { type: 'addSlide', id: 's-new', layout, at: 1 }),
    );
    await a.flush();
    const version = { json: g.engine.toJson() };
    expect(
      await a.fold([
        { of: 'sheets', checkpoint: g.engine.checkpointFull(), version },
        { of: 'c1', checkpoint: c.engine.checkpointFull() },
        { of: 'k1', checkpoint: k.engine.checkpointFull() },
      ]),
    ).toBe(true);
    // The same content again is no new version; another is.
    expect(await a.saveVersion('sheets', version)).toHaveLength(1);
    a.edit(a.change().sheets({ type: 'setCell', sheet, row: 0, col: 1, input: '99' }));
    await a.flush();
    expect(await a.saveVersion('sheets', { json: g.engine.toJson() })).toHaveLength(2);
    for (const opened of [g, c, k]) opened.close();
  }

  await using b = await openWorkbook({ backend, id: 'w2', author: ana, lazy: true });
  expect((await b.versions('sheets')).map((v) => JSON.parse(v.json) !== undefined)).toEqual([
    true,
    true,
  ]);
  const g = await b.open<Sheets>('sheets');
  const c = await b.open<Canvas>('c1');
  const k = await b.open<Deck>('k1');
  expect(g).toMatchObject({ fromCheckpoint: true, applied: 1 });
  for (const opened of [c, k]) expect(opened).toMatchObject({ fromCheckpoint: true, applied: 0 });
  expect(g?.engine.cell(sheet, 0, 0)?.input).toBe('42');
  // Folded before it, the second cell comes from the log.
  expect(g?.engine.cell(sheet, 0, 1)?.input).toBe('99');
  expect(c?.engine.pages().map((p) => p.name)).toContain('Page 2');
  expect(k?.engine.summary().slides.some((s) => s.id === 's-new')).toBe(true);
  for (const opened of [g, c, k]) opened?.close();
});

test('[CHANGE-ASSET-001] asset bytes put right after create are kept, here and in an upstream that lacked the workbook or failed', async () => {
  const bytes = new TextEncoder().encode('a picture');
  const local = fresh();
  const room = memoryBackend();
  // An upstream whose asset store fails: the device keeps the bytes all the same.
  const failing: RemoteBackend = {
    list: () => room.list(),
    create: (b, c) => room.create(b, c),
    delete: (id) => room.delete(id),
    open(id): Upstream {
      const up = room.open(id);
      return Object.assign(up, {
        assets: { ...up.assets, put: () => Promise.reject(new Error('Offline.')) },
      });
    },
  };
  const backends: [string, Backend][] = [
    ['indexedDb', local],
    ['memory', memoryBackend()],
    ['cached', withLocalCache(room, local)],
    ['cached, failing', withLocalCache(failing, local)],
  ];
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const named = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  for (const [what, backend] of backends) {
    const { book, contents } = workbook(`w-${what}`, `d-${what}`);
    // Content that names the asset, as a canvas's does.
    await backend.create(
      book,
      contents.map((c) => ({ ...c, assets: [{ id: 'picture', asset: named }] })),
    );
    const log = backend.open(book.id);
    const asset = await log.assets.put(bytes);
    expect(asset).toBe(named);
    await log[Symbol.asyncDispose]();
    await using again = backend.open(book.id);
    expect(await again.assets.get(asset), what).toEqual(bytes);
    expect(await again.assets.has([asset]), what).toEqual(new Set([asset]));
  }

  // Opened, a workbook the upstream lacks is seeded, and the upstream has the bytes it names,
  // those the failing upstream did not take too.
  expect(await room.open('w-cached, failing').assets.has([named])).toEqual(new Set());
  for (const id of ['w-cached', 'w-cached, failing']) {
    const session = await openWorkbook({
      backend: withLocalCache(room, local),
      id,
      author: ana,
      lazy: true,
    });
    // The device's copy opens at once; the upstream is seeded after.
    await vi.waitFor(async () => expect((await room.list()).map((w) => w.id)).toContain(id));
    expect(await room.open(id).assets.get(named)).toEqual(bytes);
    await session.close();
  }
});

test('[CHANGE-ASSET-001] removing a tab deletes the asset bytes nothing names any more, and none put a short while ago', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const backend = fresh();
    const { book, contents } = workbook('w-prune', 'kept', 'removed');
    await backend.create(book, contents);
    await using log = backend.open('w-prune');
    await log.open();
    const put = (s: string) => log.assets.put(new TextEncoder().encode(s));
    const named = await put('named');
    const loose = await put('loose');
    await log.commit(0, [
      change('c1', [{ kind: 'book', ops: [{ type: 'renameBook', name: 'X' }] }]),
    ]);
    await log.fold?.(1, [{ of: 'kept', json: `{"picture":{"asset":"${named}"}}` }]);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    const recent = await put('recent');
    expect(await log.assets.has([named, loose, recent])).toEqual(new Set([named, loose, recent]));
    const result = await log.commit(1, [
      change('c2', [{ kind: 'book', ops: [{ type: 'removeTab', id: 'removed' }] }]),
    ]);
    expect(result).toEqual({ accepted: 2 });
    expect(await log.assets.has([named, loose, recent])).toEqual(new Set([named, recent]));
    expect(await log.content('removed')).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test('deleting a workbook deletes its content, versions and assets', async () => {
  const backend = fresh();
  const { book, contents } = workbook('w-gone', 'g1');
  await backend.create(book, contents);
  const log = backend.open('w-gone');
  const asset = await log.assets.put(new TextEncoder().encode('bytes'));
  await log.saveVersion?.('g1', { json: contents[0]?.json ?? '' });
  expect(await backend.size('w-gone')).toBeGreaterThan(0);
  await backend.delete('w-gone');
  expect(await backend.list()).toEqual([]);
  expect(await backend.size('w-gone')).toBe(0);
  expect(await log.content('g1')).toBeUndefined();
  expect(await log.versions?.('g1')).toEqual([]);
  expect(await log.assets.has([asset])).toEqual(new Set());
  await expect(log.open()).rejects.toThrow();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test('a page’s list watcher is told of what another page of the device creates, changes, opens and deletes', async () => {
  installFakeIndexedDb();
  // Two backends of one name: two pages of the device.
  const one = backendOf({ name: NAME });
  const two = backendOf({ name: NAME });
  let told = 0;
  const stop = two.watch(() => told++);
  const { book, contents } = workbook('w-watched', 'x1');
  await one.create(book, contents);
  await settle();
  expect(told).toBeGreaterThan(0);
  expect((await two.list()).map((w) => w.id)).toEqual(['w-watched']);
  for (const step of [
    async () => {
      await using log = one.open('w-watched');
      await log.commit(0, [
        change('c1', [{ kind: 'book', ops: [{ type: 'renameBook', name: 'Y' }] }]),
      ]);
    },
    () => one.opened('w-watched'),
    () => one.delete('w-watched'),
  ]) {
    const at = told;
    await step();
    await settle();
    expect(told).toBeGreaterThan(at);
  }
  stop();
});

test('databases of two names on one page keep their own workbooks and lists, and tell only their own watchers and logs', async () => {
  installFakeIndexedDb();
  const one = backendOf({ name: 'app-one' });
  const two = backendOf({ name: 'app-two' });
  const told = { one: 0, two: 0 };
  const stops = [one.watch(() => told.one++), two.watch(() => told.two++)];
  const first = workbook('w-one', 'one-1');
  await one.create(first.book, first.contents);
  await settle();
  expect(told).toEqual({ one: told.one, two: 0 });
  expect(told.one).toBeGreaterThan(0);

  // A workbook of the same ID in the other: each keeps its own.
  const second = workbook('w-one', 'two-1');
  second.book.name = 'Other';
  await two.create(second.book, second.contents);
  await settle();
  expect(told.two).toBeGreaterThan(0);
  expect((await one.list()).map((w) => [w.id, w.name, w.tabs?.map((t) => t.id)])).toEqual([
    ['w-one', 'Notes', ['one-1']],
  ]);
  expect((await two.list()).map((w) => [w.id, w.name, w.tabs?.map((t) => t.id)])).toEqual([
    ['w-one', 'Other', ['two-1']],
  ]);

  // A change one's log accepts is not told to the other's log of the same ID, nor its watchers.
  await using logOne = one.open('w-one');
  await using logTwo = two.open('w-one');
  await logOne.open();
  await logTwo.open();
  const followed = { one: 0, two: 0 };
  const sameOne = one.open('w-one');
  sameOne.follow(() => followed.one++);
  logTwo.follow(() => followed.two++);
  const atTwo = told.two;
  expect(
    await logOne.commit(0, [
      change('c1', [{ kind: 'book', ops: [{ type: 'renameBook', name: 'Renamed' }] }]),
    ]),
  ).toEqual({ accepted: 1 });
  await settle();
  expect(followed).toEqual({ one: 1, two: 0 });
  expect(told.two).toBe(atTwo);
  expect((await one.list())[0]?.name).toBe('Renamed');
  expect((await two.list())[0]).toMatchObject({ name: 'Other', revision: 0 });
  await sameOne[Symbol.asyncDispose]();

  // Deleting from one leaves the other's.
  await one.delete('w-one');
  expect(await one.list()).toEqual([]);
  expect((await two.list()).map((w) => w.id)).toEqual(['w-one']);
  for (const stop of stops) stop();
});

test('an upgrade waiting for other pages is told by its own backend only', async () => {
  installFakeIndexedDb();
  const fake = globalThis.indexedDB;
  // Opening is blocked by another page until `release`.
  let release: (() => void) | undefined;
  const blocked = {
    open(name: string, version: number) {
      let real: IDBOpenDBRequest | undefined;
      const listeners: [string, (event: unknown) => void][] = [];
      queueMicrotask(() => {
        for (const [type, listener] of listeners) if (type === 'blocked') listener({});
      });
      release = () => {
        real = fake.open(name, version);
        for (const [type, listener] of listeners) real.addEventListener(type, listener);
      };
      return {
        get result() {
          return real?.result;
        },
        get transaction() {
          return real?.transaction ?? null;
        },
        get error() {
          return real?.error ?? null;
        },
        addEventListener: (type: string, listener: (event: unknown) => void) =>
          listeners.push([type, listener]),
      };
    },
  };
  const waiting = backendOf({ name: 'waiting', indexedDB: () => blocked as unknown as IDBFactory });
  const other = backendOf({ name: 'other' });
  let told = 0;
  const stop = waiting.onUpgradeBlocked(() => told++);
  const listed = waiting.list();
  expect(await other.list()).toEqual([]);
  await settle();
  expect([waiting.upgradeBlocked, other.upgradeBlocked, told]).toEqual([true, false, 1]);
  release?.();
  expect(await listed).toEqual([]);
  expect([waiting.upgradeBlocked, told]).toEqual([false, 2]);
  stop();
});

test('[storage] the database the app shipped (v2) is upgraded: the tabs store goes, the grids’ history turns latest last', async () => {
  expect(DB_VERSION).toBe(3);
  installFakeIndexedDb();
  using grids = Sheets.create();
  grids.apply({ type: 'renameSheet', sheet: grids.sheets()[0]?.id ?? '', name: 'Sheet1' });
  const sheetId = grids.sheets()[0]?.id ?? '';
  const { book, contents } = workbook('w-old', 'o1');
  book.tabs.push({ id: 'o2', kind: 'sheet', name: 'Sheet1', part: sheetId });
  const now = Date.now();

  // v2 as shipped: its stores and a workbook in them.
  const v2 = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 2);
    request.addEventListener('upgradeneeded', () => {
      upgrade(request.result, 0);
      const tabs = request.result.createObjectStore('tabs', { keyPath: 'id' });
      tabs.createIndex('by_book', 'book', { unique: false });
    });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
  expect(v2.objectStoreNames.contains('tabs')).toBe(true);
  await new Promise<void>((resolve) => {
    const tx = v2.transaction(['workbooks', 'tabs', 'checkpoints'], 'readwrite');
    tx.objectStore('workbooks').put({
      id: 'w-old',
      kind: 'book-model',
      revision: 0,
      book,
      contents: {},
      version: 2,
      createdAt: now,
      updatedAt: now,
      lastOpenedAt: now,
    });
    tx.objectStore('tabs').put({ id: 'o1', book: 'w-old', name: 'o1' });
    tx.objectStore('checkpoints').put({
      id: 'o1',
      book: 'w-old',
      engine: 'document',
      revision: 0,
      json: contents[0]?.json,
      history: [{ action: 'first' }, { action: 'second' }],
      updatedAt: now,
    });
    tx.objectStore('checkpoints').put({
      id: 'w-old/sheets',
      book: 'w-old',
      engine: 'sheets',
      revision: 0,
      json: grids.toJson(),
      history: [{ action: 'newest' }, { action: 'oldest' }],
      updatedAt: now,
    });
    tx.addEventListener('complete', () => resolve());
  });

  const backend = backendOf({ name: NAME });
  const [listed] = await backend.list();
  expect(listed).toMatchObject({ id: 'w-old', openedAt: now });
  expect(listed?.tabs?.map((t) => t.id)).toEqual(['o1', 'o2']);
  const v3 = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open(NAME, 3);
    request.addEventListener('success', () => resolve(request.result));
  });
  expect(v3.objectStoreNames.contains('tabs')).toBe(false);
  await using log = backend.open('w-old');
  expect((await log.content('sheets'))?.history).toEqual([
    { action: 'oldest' },
    { action: 'newest' },
  ]);
  expect((await log.content('o1'))?.history).toEqual([{ action: 'first' }, { action: 'second' }]);

  // It opens, and takes changes.
  await using session = await openWorkbook({ backend, id: 'w-old', author: ana });
  expect(session.workbook.targets().toSorted()).toEqual(['o1', 'sheets']);
  session.edit(
    session.change().sheets({ type: 'setCell', sheet: sheetId, row: 0, col: 0, input: '1' }),
  );
  await session.flush();
  expect(session.revision).toBe(1);
});
