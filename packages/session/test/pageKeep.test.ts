// CHANGE-LOG-011: own changes kept in the page's localStorage until accepted, under the page's
// Web Lock, and given to another page once the page that kept them is closed.

import { expect, test } from 'vitest';

import type { Change } from '@usual-office/core/book';

import { pageKeep } from '../src/indexeddb/pageKeep.ts';
import type { KeptChange } from '../src/kept.ts';
import { fakeLocks, fakeStorage } from './fakeLocks.ts';

const change = (id: string): Change => ({
  id,
  author: { id: 'u1', kind: 'person', name: 'Ana' },
  time: { unixMs: 1_765_190_400_000, utcOffsetMinutes: 0 },
  parts: [{ kind: 'book', ops: [{ type: 'renameBook', name: id }] }],
});

const leftOf = async (keep: ReturnType<typeof pageKeep>, book: string) => {
  let seen: KeptChange[] | undefined;
  await keep.left(book, async (kept) => {
    seen = kept;
  });
  return seen;
};

test('[CHANGE-LOG-011] a page keeps its changes until they are forgotten, and leaves them to another once it is closed', async () => {
  const storage = fakeStorage();
  const locks = fakeLocks();
  const a = pageKeep({ storage, locks, page: 'a' });
  const b = pageKeep({ storage, locks, page: 'b' });
  expect(a.page).toBe('a');
  expect(locks.held).toEqual(new Set(['usual-office-page/a', 'usual-office-page/b']));

  const note = { history: [{ tab: 'd1', entries: [{ action: 'Type' }] }] };
  const first = a.keep('w1', change('c1'), note);
  const second = a.keep('w1', change('c2'));
  a.keep('w2', change('elsewhere'));
  b.keep('w1', change('own'));
  expect(first).toMatch(/^usual-office-changes\/1\/w1\/a\/\d{17}$/);
  expect(storage.length).toBe(4);

  // A page still open keeps its changes to itself.
  expect(await leftOf(b, 'w1')).toEqual([]);

  // Closed, its changes of the workbook are another page's, oldest first, under the workbook's
  // lock; the page's own are not among them.
  locks.drop('usual-office-page/a');
  let locked = false;
  await b.left('w1', async (kept) => {
    locked = locks.held.has('usual-office-recover/w1');
    expect(kept).toEqual([
      { key: first, change: change('c1'), note },
      { key: second, change: change('c2') },
    ]);
  });
  expect(locked).toBe(true);
  expect(locks.held.has('usual-office-recover/w1')).toBe(false);

  // Forgotten, a change is no longer kept.
  b.forget(first ?? '');
  b.forget(second ?? '');
  expect(await leftOf(b, 'w1')).toEqual([]);
  expect((await leftOf(b, 'w2'))?.map((k) => k.change.id)).toEqual(['elsewhere']);
});

test('[CHANGE-LOG-011] a change too large for localStorage is kept only by the page; without locks none is recovered', async () => {
  const storage = fakeStorage();
  const locks = fakeLocks();
  const a = pageKeep({ storage, locks, page: 'a' });
  storage.full = true;
  expect(a.keep('w1', change('big'))).toBeUndefined();
  storage.full = false;
  a.keep('w1', change('small'));
  locks.drop('usual-office-page/a');
  const unlocked = pageKeep({ storage, locks: undefined, page: 'b' });
  expect(await leftOf(unlocked, 'w1')).toEqual([]);
  const b = pageKeep({ storage, locks, page: 'b' });
  expect((await leftOf(b, 'w1'))?.map((k) => k.change.id)).toEqual(['small']);
});
