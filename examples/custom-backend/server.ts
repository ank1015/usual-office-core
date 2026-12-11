// The host's server: it keeps workbooks in a backend and gives each workbook's log over HTTP.
// Requests and answers are JSON (wire.ts); assets are their bytes. A copy follows a log by long
// polling: `GET /workbooks/:id/changes?after=r&wait=ms` answers once there are changes after
// `r`, or with none when `ms` pass. Presence travels the same way.

import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { RemoteBackend } from '@usual-office/core/backend';
import type { Presence } from '@usual-office/session';

import { decode, encode } from './wire.ts';

export type Served = { url: string; close(): Promise<void> };

async function body(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Serves `backend` on a free port of this machine. */
export async function serve(backend: RemoteBackend): Promise<Served> {
  // Who waits on each workbook, woken when it changes: a commit, a seed, a presence.
  const waiting = new Map<string, Set<() => void>>();
  const wake = (id: string) => waiting.get(id)?.forEach((woken) => woken());
  // Each workbook's presence: everyone's latest, by author, and a version that counts changes.
  // A real server also drops a presence when its copy goes away.
  const presence = new Map<string, { version: number; peers: Map<string, Presence> }>();
  const presenceOf = (id: string) => {
    let kept = presence.get(id);
    if (!kept) presence.set(id, (kept = { version: 0, peers: new Map() }));
    return kept;
  };

  /** Reads until `ready`, `ms` pass or the request goes away; answers the last read. */
  async function poll<T>(
    id: string,
    ms: number,
    gone: AbortSignal,
    read: () => Promise<T>,
    ready: (value: T) => boolean,
  ): Promise<T> {
    const end = Date.now() + ms;
    for (;;) {
      // Waiting starts before reading, so a change made while reading wakes it.
      const { promise, resolve } = Promise.withResolvers<void>();
      const set = waiting.get(id) ?? new Set();
      waiting.set(id, set);
      set.add(resolve);
      gone.addEventListener('abort', () => resolve());
      const timer = setTimeout(resolve, end - Date.now());
      try {
        const value = await read();
        if (ready(value) || gone.aborted || Date.now() >= end) return value;
        await promise;
      } finally {
        set.delete(resolve);
        clearTimeout(timer);
      }
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://host');
    const [root, rawId, action, arg] = url.pathname.split('/').slice(1).map(decodeURIComponent);
    const route = `${req.method} ${action ?? ''}${arg === undefined ? '' : '/:arg'}`;
    const id = rawId ?? '';
    const gone = new AbortController();
    res.on('close', () => gone.abort());
    const send = (value: unknown) =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(encode(value));
    try {
      if (root !== 'workbooks') return res.writeHead(404).end();
      if (!rawId) {
        if (req.method === 'GET') return send(await backend.list());
        const { book, contents } = decode<{
          book: Parameters<RemoteBackend['create']>[0];
          contents: Parameters<RemoteBackend['create']>[1];
        }>((await body(req)).toString());
        return send(await backend.create(book, contents));
      }
      if (req.method === 'DELETE' && !action) {
        await backend.delete(id);
        wake(id);
        return send(null);
      }
      await using log = backend.open(id);
      const json = async <T>() => decode<T>((await body(req)).toString());
      const wait = Number(url.searchParams.get('wait') ?? 0);
      const after = Number(url.searchParams.get('after') ?? 0);
      switch (route) {
        case 'GET open':
          return send(await log.open());
        case 'GET content/:arg':
          return send(await log.content(arg ?? ''));
        case 'POST commit': {
          const { revision, changes, notes } = await json<{
            revision: number;
            changes: Parameters<typeof log.commit>[1];
            notes?: Parameters<typeof log.commit>[2];
          }>();
          const result = await log.commit(revision, changes, notes);
          if ('accepted' in result) wake(id);
          return send(result);
        }
        case 'GET changes': {
          const read = () => log.changesAfter(after);
          // Folded away (`undefined`) is an answer too.
          return send(await poll(id, wait, gone.signal, read, (a) => a?.length !== 0));
        }
        case 'POST accepted':
          return send([...((await log.accepted?.(await json<string[]>())) ?? [])]);
        case 'POST fold': {
          const { revision, contents } = await json<{
            revision: number;
            contents: Parameters<NonNullable<typeof log.fold>>[1];
          }>();
          await log.fold?.(revision, contents);
          return send(null);
        }
        case 'GET snapshot':
          return send(await log.snapshot());
        case 'POST seed': {
          const seeded = await log.seed(await json());
          if (seeded) wake(id);
          return send(seeded);
        }
        case 'PUT assets':
          return send(await log.assets.put(new Uint8Array(await body(req))));
        case 'GET assets/:arg': {
          const bytes = await log.assets.get(arg ?? '');
          if (!bytes) return res.writeHead(404).end();
          return res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(bytes);
        }
        case 'POST has':
          return send([...(await log.assets.has(await json<string[]>()))]);
        case 'GET presence': {
          const read = async () => presenceOf(id);
          const now = await poll(id, wait, gone.signal, read, (p) => p.version > after);
          return send({ version: now.version, peers: [...now.peers.values()] });
        }
        case 'POST presence': {
          const state = await json<Presence>();
          const kept = presenceOf(id);
          kept.peers.set(state.author.id, state);
          kept.version += 1;
          wake(id);
          return send(null);
        }
        default:
          return res.writeHead(404).end();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.writeHead(500, { 'content-type': 'application/json' }).end(encode({ error: message }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}
