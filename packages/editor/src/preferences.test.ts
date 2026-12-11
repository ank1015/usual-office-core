import { expect, test } from 'vitest';

import { definePreference, memoryPreferences, recentList } from './preferences.ts';
import { localPreferences } from './services/localPreferences.ts';

/** A `Storage` in memory, which refuses writes when `full`. */
function storage(full = false): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    key: (i) => [...values.keys()][i] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      if (full) throw new Error('QuotaExceededError');
      values.set(key, value);
    },
    removeItem: (key) => void values.delete(key),
  };
}

test('a preference is kept per store: editors given different stores never mix them', () => {
  const zoom = definePreference('zoom', (kept) => (typeof kept === 'number' ? kept : 1));
  const a = memoryPreferences();
  const b = memoryPreferences();
  zoom.set(a, 2);
  expect(zoom.get(a)).toBe(2);
  expect(zoom.get(b)).toBe(1);
  let told = 0;
  const stop = zoom.subscribe(a, () => told++);
  zoom.set(a, 3);
  zoom.set(b, 4);
  stop();
  zoom.set(a, 5);
  expect(told).toBe(1);
});

test('a preference checks what an older editor kept', () => {
  const store = memoryPreferences();
  store.set('flag', 'not json');
  store.set('list', '{"a":1}');
  expect(definePreference('flag', (kept) => kept === true).get(store)).toBe(false);
  expect(recentList('list', 3).get(store)).toEqual([]);
});

test('a recent list puts the latest first, once, and keeps at most its length', () => {
  const store = memoryPreferences();
  const recent = recentList('recent', 3);
  for (const value of ['a', 'b', 'c', 'a', 'd']) recent.remember(store, value);
  expect(recent.get(store)).toEqual(['d', 'a', 'c']);
  expect(JSON.parse(store.get('recent') ?? '')).toEqual(['d', 'a', 'c']);
});

test('local preferences are kept under a prefix, and in memory when storage refuses them', () => {
  const kept = storage();
  const local = localPreferences({ storage: kept });
  local.set('zoom', '2');
  expect(kept.getItem('usual-office.zoom')).toBe('2');
  expect(localPreferences({ storage: kept, prefix: 'app:' }).get('zoom')).toBeUndefined();
  local.set('zoom', undefined);
  expect(kept.getItem('usual-office.zoom')).toBeNull();

  const full = localPreferences({ storage: storage(true) });
  full.set('clip', 'x'.repeat(10));
  expect(full.get('clip')).toBe('x'.repeat(10));
});
