// A minimal IndexedDB, BroadcastChannel and localStorage in memory, for tests in Node: the
// stores, indexes, key ranges and transactions the IndexedDB backend uses, and channels between
// the pages of one process. `installFakeIndexedDb()` gives the page a new, empty one;
// `resetFakeIndexedDb()` puts the globals back. Either closes the page's database connection.

import { vi } from 'vitest';

import { resetDbForTests } from '../src/indexeddb/db.ts';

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
  /** The upgrade's transaction, while `upgradeneeded` is told. */
  transaction: FakeTransaction | null = null;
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

/** Gives the page a new, empty IndexedDB, BroadcastChannel and localStorage, closing its
 * database connection: the backend opens the new one when next used. */
export function installFakeIndexedDb(): void {
  resetDbForTests();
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
          req.transaction = new FakeTransaction(db);
          req.emit('upgradeneeded', { oldVersion });
          req.transaction = null;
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

/** Closes the page's database connection and puts back the globals the fake replaced. */
export function resetFakeIndexedDb(): void {
  resetDbForTests();
  vi.unstubAllGlobals();
}
