// A server file's versions, as Version History lists them, from made-up versions and history.

import type { HistoryEntry } from '@usual-office/core/history';
import { expect, test } from 'vitest';

import { versionRows } from './serverVersions.ts';

const sam = { id: 'acct-sam', name: 'sam@example.com' };
const robin = { id: 'guest:1', name: 'Robin' };
const claude = { id: 'agent:c1', name: 'Claude (for sam@example.com)' };

/** Changes 1 to `head`, newest first, by whoever `who` says. */
function history(head: number, who: (seq: number) => typeof sam): HistoryEntry[] {
  return Array.from({ length: head }, (_, i) => head - i).map((seq) => ({
    seq,
    id: `e${seq}`,
    at: seq * 1000,
    author: who(seq),
    items: [],
  }));
}

const kept = [
  { seq: 0, at: 100, size: 10 },
  { seq: 200, at: 200_000, size: 20 },
  { seq: 400, at: 400_000, size: 30 },
];

test('the workbook now on top, then each kept copy, with who made its changes since the last', () => {
  const entries = history(450, (seq) => (seq > 400 ? robin : seq > 200 ? claude : sam));
  const rows = versionRows(kept, entries, 450, 0);
  expect(rows.map((r) => [r.seq, r.at, r.current])).toEqual([
    [450, 450_000, true],
    [400, 400_000, false],
    [200, 200_000, false],
    [0, 100, false],
  ]);
  expect(rows.map((r) => r.editors.map((a) => a.name))).toEqual([
    ['Robin'],
    ['Claude (for sam@example.com)'],
    ['sam@example.com'],
    [],
  ]);
});

test('editors are listed once each, the latest first', () => {
  const entries = history(5, (seq) => (seq % 2 === 0 ? robin : sam));
  const [current] = versionRows([{ seq: 0, at: 1, size: 1 }], entries, 5, 0);
  expect(current?.editors.map((a) => a.id)).toEqual([sam.id, robin.id]);
});

test('the newest copy is the current version when no change came after it', () => {
  const entries = history(400, () => sam);
  const rows = versionRows(kept, entries, 400, 0);
  expect(rows.map((r) => [r.seq, r.at, r.current])).toEqual([
    [400, 400_000, true],
    [200, 200_000, false],
    [0, 100, false],
  ]);
});

test('with no history to say the head, the current version is listed apart, at the time given', () => {
  const rows = versionRows(kept, [], undefined, 777);
  expect(rows.map((r) => [r.at, r.current])).toEqual([
    [777, true],
    [400_000, false],
    [200_000, false],
    [100, false],
  ]);
  expect(rows.every((r) => r.editors.length === 0)).toBe(true);
});
