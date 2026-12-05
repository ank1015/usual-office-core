// The Worker as Cloudflare runs it, in workerd, through wrangler's test harness: built from
// wrangler.jsonc, with a D1 database of its own made by the migrations. Tests talk to it only
// over HTTP, as the app does, and read or change the database directly to see what was kept or
// to make time pass.

import { join } from 'node:path';

import type { D1Database, DurableObjectNamespace } from '@cloudflare/workers-types';
import type { Envelope } from '@usual-office/core';
import { createTestHarness, experimental_readRawConfig, type TestHarness } from 'wrangler';

const root = join(import.meta.dirname, '..');
export const ORIGIN = 'https://office.test';

export type Server = {
  /** Where requests go: ORIGIN, or `origin` as asked. */
  origin: string;
  db: D1Database;
  /** A request to the Worker; a POST from the app's own page unless `headers` say otherwise. */
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Removes every row, between tests. */
  reset: () => Promise<void>;
  dispose: () => Promise<void>;
  /**
   * Opens a WebSocket to the Worker, as a page of the app would (its Origin, `headers` such as
   * the cookie): the socket, accepted, or the response when it was not upgraded.
   */
  connect: (path: string, headers?: HeadersInit) => Promise<WebSocket>;
  /** Puts a room away as Cloudflare does when nothing happens: its connections stay open. */
  hibernate: (fileId: string) => Promise<void>;
  /** A file's room, called as the Worker calls it (RPC). */
  room: (fileId: string) => Promise<Room>;
  /** Runs SQL in a file's room's storage: to see what it keeps, or to make it as an older one. */
  roomSql: (fileId: string, query: string) => Promise<Record<string, unknown>[]>;
};

/**
 * Part of the room's RPC (src/rooms/room.ts), as the Worker and phase 4's MCP endpoint call it.
 * Written here, as the room's own types are Cloudflare's runtime's, not the tests'.
 */
export type Room = {
  changesSince(seq: number, most: number): Promise<Envelope[]>;
  snapshot(): Promise<{ seq: number; file: string }>;
  applyAsAgent(
    envelope: Envelope,
    base: number,
    agent?: { id: string; author: Envelope['author'] },
  ): Promise<{ placed: true; seq: number } | { placed: false; code: string; message: string }>;
  head(): Promise<number>;
};

type Options = {
  /** The test hook: codes returned instead of sent (on by default). */
  devCodes?: boolean;
  /** Cloudflare's send_email binding, as wrangler runs it locally. */
  email?: boolean;
  /** Without D1, as a deploy before the database is set up. */
  database?: boolean;
  /** The agents' workbooks in memory (the test hook, on by default), not in their rooms. */
  memoryWorkbooks?: boolean;
  /** Without KV, as a deploy before OAuth for agents is set up. */
  oauth?: boolean;
  /**
   * The address requests go to. The harness answers over http, so OAuth (https, or http on
   * this computer) needs a loopback one: AGENT_ORIGIN.
   */
  origin?: string;
};

/** An address OAuth accepts over the harness's http. */
export const AGENT_ORIGIN = 'http://localhost';

const TABLES = [
  'agent_feedback',
  'render_keys',
  'agent_links',
  'agent_connections',
  'guests',
  'invitations',
  'file_access',
  'links',
  'files',
  'sessions',
  'one_time_codes',
  'rate_limits',
  'accounts',
];

export async function startServer({
  devCodes = true,
  email = false,
  database = true,
  memoryWorkbooks = true,
  oauth = true,
  origin = ORIGIN,
}: Options = {}): Promise<Server> {
  const { rawConfig } = experimental_readRawConfig({ config: join(root, 'wrangler.jsonc') });
  const { env: _environments, ...config } = rawConfig;
  const harness: TestHarness = createTestHarness({
    root,
    workers: [
      {
        config: {
          ...config,
          // The app's files are not built for these tests: a page stands in for them.
          assets: { ...config.assets, directory: './test/assets' },
          vars: {
            ...(devCodes ? { DEV_CODES: 'on' } : {}),
            ...(email ? { EMAIL_FROM: 'codes@office.test' } : {}),
            ...(memoryWorkbooks ? { WORKBOOKS: 'memory' } : {}),
          },
          ...(database ? {} : { d1_databases: [] }),
          ...(oauth ? {} : { kv_namespaces: [] }),
          ...(email ? { send_email: [{ name: 'EMAIL' }] } : {}),
        },
      },
    ],
  });
  await harness.listen();
  const worker = harness.getWorker<{ DB: D1Database; ROOMS: DurableObjectNamespace }>();
  let db = undefined as unknown as D1Database;
  if (database) {
    await worker.applyD1Migrations('DB');
    db = (await worker.getEnv()).DB;
  }

  return {
    origin,
    db,
    async fetch(path, init = {}) {
      const headers = new Headers(init.headers);
      if (!headers.has('Origin') && init.method === 'POST') headers.set('Origin', origin);
      if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', '192.0.2.1');
      const response = await harness.fetch(`${origin}${path}`, {
        ...(init as object),
        headers,
      } as Parameters<typeof harness.fetch>[1]);
      // Read at once: a body left unread until after the next request can be lost ("Body has
      // already been read").
      const bytes = await response.arrayBuffer();
      return new Response(bytes, { status: response.status, headers: [...response.headers] });
    },
    async reset() {
      if (!database) return;
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)));
    },
    dispose: () => harness.close(),
    async connect(path, init = {}) {
      const headers = new Headers(init);
      headers.set('Upgrade', 'websocket');
      if (!headers.has('Origin')) headers.set('Origin', ORIGIN);
      const response = (await harness.fetch(`${ORIGIN}${path}`, {
        headers,
      } as Parameters<typeof harness.fetch>[1])) as unknown as Response & {
        // Miniflare's: accepted on this side before it is used.
        webSocket: (WebSocket & { accept: () => void }) | null;
      };
      if (response.webSocket === null) {
        throw new Error(`Not upgraded: ${response.status} ${await response.text()}`);
      }
      response.webSocket.accept();
      return response.webSocket;
    },
    async room(fileId) {
      const rooms = (await worker.getEnv()).ROOMS;
      return rooms.get(rooms.idFromName(fileId)) as unknown as Room;
    },
    hibernate: (fileId) =>
      worker.evictDurableObject('ROOMS', { name: fileId, webSockets: 'hibernate' }),
    async roomSql(fileId, query) {
      const storage = await worker.getDurableObjectStorage('ROOMS', { name: fileId });
      return storage.exec(query);
    },
  };
}

export function post(server: Server, path: string, body: unknown, headers: HeadersInit = {}) {
  return server.fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

/** Asks for a code, and gives it (the test hook returns it). */
export async function codeFor(server: Server, email: string): Promise<string> {
  const response = await post(server, '/api/auth/start', { email });
  const body = (await response.json()) as { code?: string };
  if (response.status !== 200 || body.code === undefined) {
    throw new Error(`No code for ${email}: ${response.status} ${JSON.stringify(body)}`);
  }
  return body.code;
}

/** Signs in, and gives the session's cookie, as a browser would send it back. */
export async function signIn(server: Server, email: string): Promise<string> {
  const code = await codeFor(server, email);
  const response = await post(server, '/api/auth/verify', { email, code });
  if (response.status !== 200) throw new Error(`Not signed in: ${response.status}`);
  return sessionOf(response);
}

/** The `name=value` of the session cookie a response sets. */
export function sessionOf(response: Response): string {
  const set = response.headers.get('Set-Cookie') ?? '';
  return set.split(';')[0] ?? '';
}
