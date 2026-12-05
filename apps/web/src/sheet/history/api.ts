// A server file's history (GET /api/files/:id/history, packages/core/src/history.ts) and its
// versions (GET /api/files/:id/versions, /versions/:seq, apps/server/src/files/routes.ts), and
// how pages of the history are put together as more are fetched.

import type { HistoryEntry, HistoryPage } from '@usual-office/core/history';

/** Why the server did not answer: signed out, not one's file, offline, or anything else. */
export type Problem = 'signed_out' | 'no_access' | 'offline' | 'unavailable';

export type Answer<T> =
  | { ok: true; value: T }
  /** `retryAfter`: busy, ask again after so many seconds (the server's `Retry-After`). */
  | { ok: false; problem: Problem; retryAfter?: number };

type Fetch = typeof fetch;

/** A GET of the API. `fetcher` is the browser's `fetch`, or a test's. */
export async function getJson<T>(path: string, fetcher: Fetch = fetch): Promise<Answer<T>> {
  if (globalThis.navigator?.onLine === false) return { ok: false, problem: 'offline' };
  let response: Response;
  try {
    response = await fetcher(path, { credentials: 'same-origin' });
  } catch {
    // fetch fails only when the network does.
    return { ok: false, problem: 'offline' };
  }
  // Not the API's answer (no server, as under `vite preview`): as if offline.
  if (!(response.headers.get('Content-Type') ?? '').startsWith('application/json')) {
    return { ok: false, problem: 'offline' };
  }
  if (response.status === 401) return { ok: false, problem: 'signed_out' };
  if (response.status === 403 || response.status === 404)
    return { ok: false, problem: 'no_access' };
  if (!response.ok) {
    const after = Number(response.headers.get('Retry-After') ?? Number.NaN);
    return response.status === 503 && Number.isFinite(after) && after >= 0
      ? { ok: false, problem: 'unavailable', retryAfter: after }
      : { ok: false, problem: 'unavailable' };
  }
  return { ok: true, value: (await response.json()) as T };
}

export type HistoryQuery = {
  before?: number | undefined;
  limit?: number | undefined;
  sheet?: string | undefined;
  range?: string | undefined;
};

/** The history's path, with the query's parameters given. */
export function historyPath(file: string, query: HistoryQuery = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const search = params.toString();
  return `/api/files/${encodeURIComponent(file)}/history${search === '' ? '' : `?${search}`}`;
}

export const fetchHistory = (file: string, query: HistoryQuery = {}, fetcher: Fetch = fetch) =>
  getJson<HistoryPage>(historyPath(file, query), fetcher);

/** A version the server keeps: a copy of the workbook after change `seq`. */
export type ServerVersion = { seq: number; at: number; size: number };

export async function fetchVersions(
  file: string,
  fetcher: Fetch = fetch,
): Promise<Answer<ServerVersion[]>> {
  const answer = await getJson<{ versions: ServerVersion[] }>(
    `/api/files/${encodeURIComponent(file)}/versions`,
    fetcher,
  );
  return answer.ok ? { ok: true, value: answer.value.versions } : answer;
}

export async function fetchVersion(
  file: string,
  seq: number,
  fetcher: Fetch = fetch,
): Promise<Answer<{ seq: number; at: number; file: string }>> {
  const answer = await getJson<{ version: { seq: number; at: number; file: string } }>(
    `/api/files/${encodeURIComponent(file)}/versions/${seq}`,
    fetcher,
  );
  return answer.ok ? { ok: true, value: answer.value.version } : answer;
}

/** The changes fetched so far, newest first; `more` while older ones may be fetched. */
export type Fetched = { entries: HistoryEntry[]; more: boolean };

/** An older page, after those fetched. */
export function withOlder(fetched: Fetched, page: HistoryPage): Fetched {
  const last = fetched.entries.at(-1)?.seq ?? Infinity;
  return {
    entries: [...fetched.entries, ...page.entries.filter((e) => e.seq < last)],
    more: page.more,
  };
}

/**
 * The changes of a page of the newest that are newer than `top`, the newest fetched. The page
 * may not reach it (more came than a page holds): `reached` says whether it did, or the page
 * before its last must be fetched too.
 */
export function newerThan(
  top: number,
  page: HistoryPage,
): { newer: HistoryEntry[]; reached: boolean } {
  const newer = page.entries.filter((e) => e.seq > top);
  return { newer, reached: !page.more || newer.length < page.entries.length };
}

/** Newer changes, gathered newest first, on top of those fetched. */
export function withNewer(fetched: Fetched, newer: readonly HistoryEntry[]): Fetched {
  const top = fetched.entries[0]?.seq ?? 0;
  return { ...fetched, entries: [...newer.filter((e) => e.seq > top), ...fetched.entries] };
}
