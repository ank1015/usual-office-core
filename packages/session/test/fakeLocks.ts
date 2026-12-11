// Web Locks and a `localStorage` in memory, for `pageKeep` in tests: a page's lock is held until
// the test lets it go (`drop`), as when the page closes.

import type { PageLocks } from '../src/indexeddb/pageKeep.ts';

export function fakeLocks(): PageLocks & { drop(name: string): void; held: Set<string> } {
  const held = new Set<string>();
  const waiting: (() => void)[] = [];
  const free = () => {
    for (const wake of waiting.splice(0)) wake();
  };
  const request = async (name: string, use: (lock: Lock | null) => Promise<unknown>) => {
    while (held.has(name)) await new Promise<void>((resolve) => waiting.push(resolve));
    held.add(name);
    try {
      return await use({ name, mode: 'exclusive' });
    } finally {
      held.delete(name);
      free();
    }
  };
  return {
    request: request as unknown as PageLocks['request'],
    query: async () => ({ held: [...held].map((name) => ({ name, mode: 'exclusive' as const })) }),
    drop(name) {
      held.delete(name);
      free();
    },
    held,
  };
}

/** A `Storage` in memory; `full` makes it refuse what is set. */
export function fakeStorage(): Storage & { full: boolean } {
  const items = new Map<string, string>();
  return {
    full: false,
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) {
      if (this.full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      items.set(key, String(value));
    },
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
  };
}
