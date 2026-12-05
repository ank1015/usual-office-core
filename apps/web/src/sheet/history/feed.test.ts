// The changes a pane shows, fetched page by page from a made-up server's history.

import type { HistoryEntry, HistoryPage } from '@usual-office/core/history';
import { expect, test } from 'vitest';

import { ChangesFeed } from './feed.ts';

const author = { id: 'acct-1', name: 'sam@example.com' };

/** A server whose history is `head` changes, answering as GET /api/files/:id/history does. */
function server(head: number) {
  const state = { head, asked: [] as URLSearchParams[], status: 200 };
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    state.asked.push(url.searchParams);
    if (state.status !== 200) {
      return new Response(JSON.stringify({ error: 'signed_out' }), {
        status: state.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const before = Number(url.searchParams.get('before') ?? state.head + 1);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const entries: HistoryEntry[] = [];
    for (let seq = Math.min(before - 1, state.head); seq >= 1 && entries.length < limit; seq--) {
      entries.push({ seq, id: `e${seq}`, at: seq * 1000, author, items: [] });
    }
    const page: HistoryPage = {
      head: state.head,
      entries,
      more: (entries.at(-1)?.seq ?? 1) > 1,
    };
    return new Response(JSON.stringify(page), { headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { state, fetcher };
}

const seqs = (feed: ChangesFeed) => feed.state.entries.map((e) => e.seq);

test('the newest page first, then older pages as asked, until there are none', async () => {
  const { state, fetcher } = server(12);
  const feed = new ChangesFeed('f1', { limit: 5, fetcher, sheet: 's1' });
  expect(feed.state.loading).toBe(true);
  await feed.start();
  expect(seqs(feed)).toEqual([12, 11, 10, 9, 8]);
  expect(feed.state).toMatchObject({ loading: false, more: true });
  expect(state.asked[0]?.get('sheet')).toBe('s1');
  // Asked twice at once: fetched once.
  void feed.older();
  await feed.older();
  expect(seqs(feed)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  expect(state.asked.map((p) => p.get('before'))).toEqual([null, '8']);
  await feed.older();
  expect(seqs(feed).at(-1)).toBe(1);
  expect(feed.state.more).toBe(false);
  await feed.older();
  expect(state.asked).toHaveLength(3);
});

test('newer changes go on top, fetched once for many placed, and all of them', async () => {
  const { state, fetcher } = server(3);
  const feed = new ChangesFeed('f1', { limit: 5, fetcher });
  await feed.start();
  expect(seqs(feed)).toEqual([3, 2, 1]);
  // Twelve placed while open, told one by one: more than a page.
  state.head = 15;
  const told = Array.from({ length: 12 }, () => feed.newer());
  await Promise.all(told);
  expect(seqs(feed)).toEqual([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  // The newest page, then those before it until the newest fetched before.
  expect(state.asked.slice(1).map((p) => p.get('before'))).toEqual([null, '11', '6']);
});

test('told of changes before the first page came, it fetches them after it', async () => {
  const { state, fetcher } = server(2);
  const feed = new ChangesFeed('f1', { fetcher });
  const started = feed.start();
  state.head = 3;
  await Promise.all([started, feed.newer()]);
  expect(seqs(feed)).toEqual([3, 2, 1]);
});

test("a server's refusal is kept to show, and starting again clears it", async () => {
  const { state, fetcher } = server(2);
  state.status = 401;
  const feed = new ChangesFeed('f1', { fetcher });
  await feed.start();
  expect(feed.state).toMatchObject({ loading: false, problem: 'signed_out', entries: [] });
  state.status = 200;
  await feed.start();
  expect(feed.state.problem).toBeUndefined();
  expect(seqs(feed)).toEqual([2, 1]);
});

test('offline, or not the API answering, is offline; stopped, answers are dropped', async () => {
  const failing = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;
  const feed = new ChangesFeed('f1', { fetcher: failing });
  await feed.start();
  expect(feed.state.problem).toBe('offline');
  const html = (async () =>
    new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })) as typeof fetch;
  const other = new ChangesFeed('f1', { fetcher: html });
  await other.start();
  expect(other.state.problem).toBe('offline');

  const { fetcher } = server(2);
  const stopped = new ChangesFeed('f1', { fetcher });
  const starting = stopped.start();
  stopped.stop();
  await starting;
  expect(stopped.state.loading).toBe(true);
});

test('while the server works out older changes (503, Retry-After), it asks again quietly', async () => {
  const { state, fetcher } = server(3);
  let busy = 2;
  const waits: number[] = [];
  const slow = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (busy > 0) {
      busy -= 1;
      return new Response(JSON.stringify({ error: 'unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
      });
    }
    return fetcher(input, init);
  }) as typeof fetch;
  const feed = new ChangesFeed('f1', {
    fetcher: slow,
    wait: async (ms) => {
      waits.push(ms);
      // Still loading, with no problem shown, while it waits.
      expect(feed.state).toMatchObject({ loading: true, problem: undefined });
    },
  });
  await feed.start();
  expect(waits).toEqual([1000, 1000]);
  expect(seqs(feed)).toEqual([3, 2, 1]);
  expect(state.asked).toHaveLength(1);

  // Busy for longer than it waits: unavailable, shown.
  busy = 100;
  const tired = new ChangesFeed('f1', { fetcher: slow, wait: async () => undefined });
  await tired.start();
  expect(tired.state.problem).toBe('unavailable');
});
