// The backend as a page or a Node program sees it: each call is a request to the host's server
// (server.ts), made with `fetch`. A log follows by long polling, from the latest revision it
// knows of, and stops when told to or disposed.

import type {
  Accepted,
  CommitResult,
  RemoteBackend,
  Upstream,
  WorkbookSummary,
} from '@usual-office/core/backend';
import type { Presence, PresenceChannel } from '@usual-office/session';

import { decode, encode } from './wire.ts';

/** How long a long poll waits on the server before answering with nothing new. */
const WAIT_MS = 20_000;

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new Error(decode<{ error?: string }>(text || 'null')?.error ?? res.statusText);
  return decode<T>(text);
}
const post = <T>(url: string, value: unknown, method = 'POST') =>
  call<T>(url, { method, body: encode(value), headers: { 'content-type': 'application/json' } });

/** Calls `poll` again and again until `stop` aborts, telling `listener` of each answer. A failed
 * request is tried again a second later. */
function repeat<T>(stop: AbortSignal, poll: () => Promise<T>, listener: (value: T) => boolean) {
  void (async () => {
    while (!stop.aborted) {
      try {
        const value = await poll();
        if (stop.aborted || !listener(value)) return;
      } catch {
        if (!stop.aborted) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  })();
}

/** Workbooks kept by the server at `url`. */
export class HttpBackend implements RemoteBackend {
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }

  list(): Promise<WorkbookSummary[]> {
    return call(`${this.url}/workbooks`);
  }
  create(...[book, contents]: Parameters<RemoteBackend['create']>): Promise<WorkbookSummary> {
    return post(`${this.url}/workbooks`, { book, contents });
  }
  async delete(id: string): Promise<void> {
    await call(`${this.url}/workbooks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  open(id: string): Upstream {
    const at = `${this.url}/workbooks/${encodeURIComponent(id)}`;
    // The latest revision this log knows of: where following starts.
    let known: number | undefined;
    const saw = (revision: number) => (known = Math.max(known ?? 0, revision));
    const follows = new Set<AbortController>();
    return {
      id,
      async open() {
        const opened = await call<Awaited<ReturnType<Upstream['open']>>>(`${at}/open`);
        saw(opened.revision);
        return opened;
      },
      content: (of) => call(`${at}/content/${encodeURIComponent(of)}`),
      async commit(revision, changes, notes) {
        const result = await post<CommitResult>(`${at}/commit`, { revision, changes, notes });
        if ('accepted' in result) saw(result.accepted + changes.length - 1);
        return result;
      },
      changesAfter: (revision) => call(`${at}/changes?after=${revision}`),
      accepted: async (ids) => new Set(await post<string[]>(`${at}/accepted`, ids)),
      fold: (revision, contents) => post(`${at}/fold`, { revision, contents }),
      snapshot: () => call(`${at}/snapshot`),
      seed: (snapshot) => post(`${at}/seed`, snapshot),
      follow(listener) {
        const stop = new AbortController();
        follows.add(stop);
        let after = known;
        repeat(
          stop.signal,
          async () => {
            // A log followed before it was opened starts at the latest revision.
            after ??= (await call<{ revision: number }>(`${at}/open`)).revision;
            const url = `${at}/changes?after=${after}&wait=${WAIT_MS}`;
            return call<Accepted[] | undefined>(url, { signal: stop.signal });
          },
          (accepted) => {
            // Changes folded away before this log followed them: its next commit is answered
            // `{ folded: true }`, and the copy opens the workbook again.
            if (!accepted) return false;
            const last = accepted.at(-1);
            if (last) {
              after = last.revision;
              saw(after);
              listener(accepted);
            }
            return true;
          },
        );
        return () => {
          stop.abort();
          follows.delete(stop);
        };
      },
      assets: {
        put: (bytes) =>
          call(`${at}/assets`, { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer> }),
        async get(asset) {
          const res = await fetch(`${at}/assets/${asset}`);
          return res.ok ? new Uint8Array(await res.arrayBuffer()) : undefined;
        },
        has: async (ids) => new Set(await post<string[]>(`${at}/has`, ids)),
      },
      async [Symbol.asyncDispose]() {
        for (const stop of follows) stop.abort();
        follows.clear();
      },
    };
  }

  /** The presence of everyone in workbook `id`, through the same server. */
  presence(id: string): PresenceChannel {
    const at = `${this.url}/workbooks/${encodeURIComponent(id)}/presence`;
    return {
      publish(state) {
        post(at, state).catch(() => {});
      },
      subscribe(listener) {
        const stop = new AbortController();
        let version = 0;
        repeat(
          stop.signal,
          () =>
            call<{ version: number; peers: Presence[] }>(`${at}?after=${version}&wait=${WAIT_MS}`, {
              signal: stop.signal,
            }),
          (now) => {
            if (now.version > version) listener(now.peers);
            version = now.version;
            return true;
          },
        );
        return () => stop.abort();
      },
    };
  }
}
