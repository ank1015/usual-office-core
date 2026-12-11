// Own changes kept in the page's `localStorage` until the log accepts them (CHANGE-LOG-011):
// written at once, so a page closed before its commit is answered leaves them, and the next page
// to open the workbook commits them (`Session.recover`). Each page holds a Web Lock while it
// lives, so the changes of a page still open are left to it.

import type { CommitNote } from '@usual-office/core/backend';
import type { Change } from '@usual-office/core/book';

import type { KeptChange, KeptChanges } from '../kept.ts';

const PENDING = 'usual-office-changes/1/';
const pageLock = (page: string) => 'usual-office-page/' + page;
const recoverLock = (book: string) => 'usual-office-recover/' + book;
/** A kept change's order among a workbook's, from its key. */
const orderOf = (key: string) => key.split('/').at(-1) ?? '';

/** The locks a page's keep takes: the page's `navigator.locks`, or a test's. */
export type PageLocks = Pick<LockManager, 'request' | 'query'>;

export type PageKeepOptions = {
  /** Where the changes are kept. Default: the page's `localStorage`. */
  storage?: Storage;
  /** The page's locks. Default: `navigator.locks`. Without them (given as `undefined`, or a
   * page without Web Locks), nothing is recovered. */
  locks?: PageLocks | undefined;
  /** This page's ID. Default: one for the page, the same for every `pageKeep()`. */
  page?: string;
};

/** This page's ID, and the lock it holds while it lives, taken when first asked for. */
let thisPage: string | undefined;

/** Holds the page's lock until the page closes. */
function hold(locks: PageLocks | undefined, page: string) {
  void locks
    ?.request(pageLock(page), () => new Promise<void>(() => undefined))
    .catch(() => undefined);
}

/**
 * Own changes kept in `localStorage` under `usual-office-changes/1/<workbook>/<page>/<order>`,
 * the page holding the lock `usual-office-page/<page>` while it lives. `left` runs under the lock
 * `usual-office-recover/<workbook>`, with the changes of pages whose lock is not held.
 */
export function pageKeep(options: PageKeepOptions = {}): KeptChanges & { readonly page: string } {
  const storage = () => options.storage ?? globalThis.localStorage;
  const locks = 'locks' in options ? options.locks : globalThis.navigator?.locks;
  let page = options.page;
  if (!page) {
    if (!thisPage) {
      thisPage = crypto.randomUUID();
      hold(locks, thisPage);
    }
    page = thisPage;
  } else hold(locks, page);
  const me = page;
  let order = 0;

  /** The keys other pages kept a workbook's changes under, oldest first, with their page. */
  const keptByOthers = (book: string): [string, string][] => {
    try {
      const store = storage();
      const prefix = PENDING + book + '/';
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
      return keys
        .map((key): [string, string] => [key, key.slice(prefix.length).split('/')[0] ?? ''])
        .filter(([, owner]) => owner !== me)
        .toSorted(([a], [b]) => orderOf(a).localeCompare(orderOf(b)));
    } catch {
      return [];
    }
  };

  return {
    page: me,
    keep(book: string, change: Change, note?: CommitNote) {
      order = Math.max(order + 1, Date.now() * 1000);
      const key = `${PENDING}${book}/${me}/${String(order).padStart(17, '0')}`;
      try {
        storage().setItem(key, JSON.stringify({ change, ...(note && { note }) }));
        return key;
      } catch {
        // The localStorage quota is smaller than IndexedDB's: a large change is kept only here.
        return undefined;
      }
    },
    forget(key: string) {
      try {
        storage().removeItem(key);
      } catch {
        // Nothing to forget.
      }
    },
    async left(book, use) {
      if (!locks || !keptByOthers(book).length) return use([]);
      await locks.request(recoverLock(book), async () => {
        const held = new Set(((await locks.query()).held ?? []).map((l) => l.name));
        const left = keptByOthers(book).flatMap(([key, owner]): KeptChange[] => {
          if (held.has(pageLock(owner))) return [];
          try {
            const data = storage().getItem(key);
            const value = data ? (JSON.parse(data) as Omit<KeptChange, 'key'>) : undefined;
            return value?.change?.id ? [{ key, ...value }] : [];
          } catch {
            return [];
          }
        });
        await use(left);
      });
    },
  };
}
