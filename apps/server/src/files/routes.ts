// Files on the server, and sharing them: the routes under /api/files and /api/links.
//
//   GET  /api/files                        my files: owned, and shared with me
//   POST /api/files                        {name, content, changes?}: a file from a workbook (a backup)
//   GET  /api/files/:id                    a file's metadata, with my role
//   POST /api/files/:id/rename             {name}: owner or editor
//   POST /api/files/:id/delete             owner: the file and its room go
//   GET  /api/files/:id/versions           its kept copies (snapshots), newest first
//   GET  /api/files/:id/versions/:seq      one, with its file
//   GET  /api/files/:id/history            what its changes did, newest first (core/history.ts)
//   GET  /api/files/:id/socket             the room's WebSocket (protocol.ts)
//   GET  /api/files/:id/sharing            who has access, and (for the owner) its link
//   POST /api/files/:id/invite             {email, role}: owner
//   POST /api/files/:id/access             {email, role | null}: owner changes or removes access
//   POST /api/files/:id/link               {enabled, role}: owner turns the link on or off
//   POST /api/files/:id/link/token         owner: another token for the link, to copy
//   POST /api/files/:id/link/revoke        owner: every token of the link stops working
//   POST /api/links/open                   {token, name}: a link opened, as a guest

import { normalEmail } from '../auth.ts';
import { randomToken, sha256Hex } from '../crypto.ts';
import type { Env } from '../env.ts';
import { clientAddress, cookie, json, readBody, refuseOtherOrigins } from '../http.ts';
import { overLimit } from '../rateLimit.ts';
import { type Audience, IDENTITY_HEADER, type Role } from '../rooms/identity.ts';
import type { HistoryPage } from '@usual-office/core/history';
import type { AgentBrand } from '@usual-office/core/protocol';

import type { HistoryQuery } from '../rooms/history.ts';
import { MAX_WORKBOOK_BYTES } from '../rooms/limits.ts';
import { CLOSE } from '../rooms/room.ts';
import { type Account, guestCookieName, identityFor, roleOf, signedIn } from './access.ts';

/** The reasons these routes give for refusing, which the app matches on. Never changed once shipped. */
export type FilesError =
  | 'not_found'
  | 'method_not_allowed'
  | 'forbidden'
  | 'signed_out'
  | 'unsupported_media_type'
  | 'invalid_request'
  | 'invalid_name'
  | 'invalid_email'
  | 'invalid_role'
  | 'invalid_file'
  | 'too_large'
  | 'too_many_files'
  | 'too_many_requests'
  | 'upgrade_required'
  | 'unavailable';

function refuse(status: number, error: FilesError, headers: HeadersInit = {}): Response {
  return json({ error }, status, headers);
}

const DAY = 24 * 60 * 60_000;
/** How long a guest stays one, from opening the link. */
export const GUEST_LIFETIME = 30 * DAY;
/** The most files an account may own on the server. */
export const MAX_FILES = 1000;
/** The longest name a file or a guest may have. */
const MAX_NAME = 255;
const MAX_GUEST_NAME = 60;
/** A backup's body: its file and the changes after it. */
const MAX_UPLOAD = 2 * MAX_WORKBOOK_BYTES + 1024 * 1024;
/** Links opened from one address on the internet. */
const OPEN_LIMIT = { max: 60, windowMs: 60 * 60_000 };

type Context = { request: Request; env: Env; db: D1Database; params: string[] };
type Handler = (context: Context) => Promise<Response>;

const ROUTES: [method: 'GET' | 'POST', pattern: RegExp, run: Handler][] = [
  ['GET', /^\/api\/files$/, list],
  ['POST', /^\/api\/files$/, create],
  ['GET', /^\/api\/files\/([^/]+)$/, metadata],
  ['POST', /^\/api\/files\/([^/]+)\/rename$/, rename],
  ['POST', /^\/api\/files\/([^/]+)\/delete$/, remove],
  ['GET', /^\/api\/files\/([^/]+)\/versions$/, versions],
  ['GET', /^\/api\/files\/([^/]+)\/versions\/(\d+)$/, version],
  ['GET', /^\/api\/files\/([^/]+)\/history$/, history],
  ['GET', /^\/api\/files\/([^/]+)\/socket$/, socket],
  ['GET', /^\/api\/files\/([^/]+)\/sharing$/, sharing],
  ['POST', /^\/api\/files\/([^/]+)\/invite$/, invite],
  ['POST', /^\/api\/files\/([^/]+)\/access$/, access],
  ['POST', /^\/api\/files\/([^/]+)\/link$/, link],
  ['POST', /^\/api\/files\/([^/]+)\/link\/token$/, linkToken],
  ['POST', /^\/api\/files\/([^/]+)\/link\/revoke$/, revokeLink],
  ['POST', /^\/api\/links\/open$/, openLink],
];

/** Whether a path is one of these routes', for src/index.ts. */
export function isFilesPath(pathname: string): boolean {
  return pathname.startsWith('/api/files') || pathname.startsWith('/api/links/');
}

export function files(request: Request, env: Env, db: D1Database): Promise<Response> {
  const { pathname } = new URL(request.url);
  let allowed: string | undefined;
  for (const [method, pattern, run] of ROUTES) {
    const match = pattern.exec(pathname);
    if (match === null) continue;
    if (request.method !== method) {
      allowed ??= method;
      continue;
    }
    const params = match.slice(1).map((part) => decodeURIComponent(part));
    return run({ request, env, db, params });
  }
  return Promise.resolve(
    allowed === undefined
      ? refuse(404, 'not_found')
      : refuse(405, 'method_not_allowed', { Allow: allowed }),
  );
}

function roomOf(env: Env, fileId: string) {
  return env.ROOMS.get(env.ROOMS.idFromName(fileId));
}

type FileRow = {
  id: string;
  name: string;
  owner_email: string;
  role: Role;
  created_at: number;
  updated_at: number;
};

function fileOf(row: FileRow) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    owner: row.owner_email,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const FILE_COLUMNS = `files.id, files.name, owners.email AS owner_email, files.created_at,
  files.updated_at`;

async function fileFor(db: D1Database, fileId: string, account: Account) {
  const row = await db
    .prepare(
      `SELECT ${FILE_COLUMNS},
         CASE WHEN files.owner_id = ?2 THEN 'owner' ELSE file_access.role END AS role
       FROM files JOIN accounts AS owners ON owners.id = files.owner_id
       LEFT JOIN file_access ON file_access.file_id = files.id AND file_access.account_id = ?2
       WHERE files.id = ?1`,
    )
    .bind(fileId, account.id)
    .first<FileRow & { role: Role | null }>();
  return row === null || row.role === null ? undefined : fileOf(row);
}

/**
 * The signed-in account and its role for the file, or the refusal: 401 signed out, 404 when it
 * has no access (as when there is no such file: which files exist is not said), 403 when its role
 * is not one of `roles`.
 */
async function withRole(
  { request, db, params }: Context,
  roles: readonly Role[],
): Promise<{ account: Account; role: Role; fileId: string } | Response> {
  const account = await signedIn(request, db);
  if (account === undefined) return refuse(401, 'signed_out');
  const fileId = params[0] ?? '';
  const role = await roleOf(db, fileId, account);
  if (role === undefined) return refuse(404, 'not_found');
  if (!roles.includes(role)) return refuse(403, 'forbidden');
  return { account, role, fileId };
}

const ANY: readonly Role[] = ['owner', 'edit', 'view'];
const EDITORS: readonly Role[] = ['owner', 'edit'];
const OWNER: readonly Role[] = ['owner'];

function nameOf(value: unknown, max = MAX_NAME): string | undefined {
  if (typeof value !== 'string') return undefined;
  const name = value.trim();
  return name.length === 0 || name.length > max ? undefined : name;
}

function shareRoleOf(value: unknown): 'view' | 'edit' | undefined {
  return value === 'view' || value === 'edit' ? value : undefined;
}

// ---- Files ----

async function list({ request, db }: Context): Promise<Response> {
  const account = await signedIn(request, db);
  if (account === undefined) return refuse(401, 'signed_out');
  const { results } = await db
    .prepare(
      `SELECT ${FILE_COLUMNS}, 'owner' AS role
       FROM files JOIN accounts AS owners ON owners.id = files.owner_id
       WHERE files.owner_id = ?1
       UNION ALL
       SELECT ${FILE_COLUMNS}, file_access.role AS role
       FROM file_access JOIN files ON files.id = file_access.file_id
       JOIN accounts AS owners ON owners.id = files.owner_id
       WHERE file_access.account_id = ?1
       ORDER BY updated_at DESC`,
    )
    .bind(account.id)
    .all<FileRow>();
  return json({ files: results.map(fileOf) });
}

/** A JSON object of up to `max` bytes, from this site's own pages. */
async function readLargeBody(
  request: Request,
  max: number,
): Promise<Record<string, unknown> | Response> {
  const refused = refuseOtherOrigins(request);
  if (refused !== undefined) return refused;
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    return refuse(415, 'unsupported_media_type');
  }
  if (Number(request.headers.get('Content-Length') ?? 0) > max) return refuse(413, 'too_large');
  const text = await request.text();
  if (text.length > max) return refuse(413, 'too_large');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse(400, 'invalid_request');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse(400, 'invalid_request');
  }
  return body as Record<string, unknown>;
}

async function create({ request, env, db }: Context): Promise<Response> {
  const body = await readLargeBody(request, MAX_UPLOAD);
  if (body instanceof Response) return body;
  const account = await signedIn(request, db);
  if (account === undefined) return refuse(401, 'signed_out');
  const name = nameOf(body['name']);
  if (name === undefined) return refuse(400, 'invalid_name');
  const content = body['content'];
  const changes = body['changes'] ?? [];
  if (typeof content !== 'string' || !Array.isArray(changes)) {
    return refuse(400, 'invalid_request');
  }
  const owned = await db
    .prepare('SELECT COUNT(*) AS n FROM files WHERE owner_id = ?1')
    .bind(account.id)
    .first<number>('n');
  if ((owned ?? 0) >= MAX_FILES) return refuse(403, 'too_many_files');

  const id = crypto.randomUUID();
  // The room first: a file that does not open is never listed.
  const created = await roomOf(env, id).create(id, content, changes);
  if (!created.ok) {
    return created.code === 'too_large'
      ? refuse(413, 'too_large')
      : json({ error: 'invalid_file', message: created.message }, 422);
  }
  const now = Date.now();
  await db
    .prepare(
      'INSERT INTO files (id, owner_id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
    )
    .bind(id, account.id, name, now)
    .run();
  return json(
    {
      file: {
        id,
        name,
        role: 'owner',
        owner: account.email,
        createdAt: now,
        updatedAt: now,
      },
    },
    201,
  );
}

async function metadata(context: Context): Promise<Response> {
  const found = await withRole(context, ANY);
  if (found instanceof Response) return found;
  const file = await fileFor(context.db, found.fileId, found.account);
  return file === undefined ? refuse(404, 'not_found') : json({ file });
}

async function rename(context: Context): Promise<Response> {
  const body = await readBody(context.request);
  if (body instanceof Response) return body;
  const found = await withRole(context, EDITORS);
  if (found instanceof Response) return found;
  const name = nameOf(body['name']);
  if (name === undefined) return refuse(400, 'invalid_name');
  await context.db
    .prepare('UPDATE files SET name = ?2, updated_at = ?3 WHERE id = ?1')
    .bind(found.fileId, name, Date.now())
    .run();
  return json({ file: await fileFor(context.db, found.fileId, found.account) });
}

async function remove(context: Context): Promise<Response> {
  const refused = refuseOtherOrigins(context.request);
  if (refused !== undefined) return refused;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  // Access goes first (its rows go with the file's), then what the room kept.
  await context.db.prepare('DELETE FROM files WHERE id = ?1').bind(found.fileId).run();
  await roomOf(context.env, found.fileId).destroy();
  return json({ ok: true });
}

async function versions(context: Context): Promise<Response> {
  const found = await withRole(context, ANY);
  if (found instanceof Response) return found;
  return json({ versions: await roomOf(context.env, found.fileId).versions() });
}

async function version(context: Context): Promise<Response> {
  const found = await withRole(context, ANY);
  if (found instanceof Response) return found;
  const kept = await roomOf(context.env, found.fileId).version(Number(context.params[1]));
  return kept === undefined ? refuse(404, 'not_found') : json({ version: kept });
}

/** A history page's entries, unless asked for fewer, and at most. */
const HISTORY_PAGE = 50;
const MAX_HISTORY_PAGE = 200;
/**
 * The most times a request asks the room for history while it works out what older changes did
 * (each a part of it, see src/rooms/history.ts); past it, 503: asked again, it goes on.
 */
const HISTORY_STEPS = 40;

/** A count in a query: a whole number from 1, or undefined when it is not one. */
function countOf(text: string | null): number | undefined {
  if (text === null || !/^[1-9]\d{0,15}$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
}

const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

function columnOf(letters: string): number {
  let n = 0;
  for (const c of letters.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** A corner of a range's address: a cell (`B2`), a column (`B`) or a row (`2`). */
function cornerOf(part: string): { col: number | undefined; row: number | undefined } | undefined {
  const match = /^([a-z]{1,3})?(\d{1,7})?$/i.exec(part);
  if (match === null || (match[1] === undefined && match[2] === undefined)) return undefined;
  return {
    col: match[1] === undefined ? undefined : columnOf(match[1]),
    row: match[2] === undefined ? undefined : Number(match[2]) - 1,
  };
}

/** A range's address (`B2`, `A1:D30`, `A:C`, `2:4`, with `$` or not), or undefined. */
export function rangeOf(address: string): HistoryQuery['range'] {
  const plain = address.replaceAll('$', '').trim();
  const [first = '', last = first, extra] = plain.split(':');
  if (extra !== undefined || first === '') return undefined;
  const a = cornerOf(first);
  const b = cornerOf(last);
  if (a === undefined || b === undefined) return undefined;
  // Both corners are cells, or both columns (`A:C`), or both rows (`2:4`).
  if ((a.col === undefined) !== (b.col === undefined)) return undefined;
  if ((a.row === undefined) !== (b.row === undefined)) return undefined;
  if (a.col === undefined && !plain.includes(':')) return undefined;
  if (a.row === undefined && !plain.includes(':')) return undefined;
  const startRow = Math.min(a.row ?? 0, b.row ?? 0);
  const endRow = a.row === undefined ? MAX_ROWS - 1 : Math.max(a.row, b.row ?? a.row);
  const startCol = Math.min(a.col ?? 0, b.col ?? 0);
  const endCol = a.col === undefined ? MAX_COLS - 1 : Math.max(a.col, b.col ?? a.col);
  if (startRow < 0 || endRow >= MAX_ROWS || endCol >= MAX_COLS) return undefined;
  return { startRow, startCol, endRow, endCol };
}

/** What a history request asks, or undefined when it is not one. */
function historyQueryOf(url: URL): HistoryQuery | undefined {
  const params = url.searchParams;
  const before = params.get('before');
  const limit = params.get('limit');
  const sheet = params.get('sheet');
  const range = params.get('range');
  const query: HistoryQuery = { limit: HISTORY_PAGE };
  if (before !== null) {
    query.before = countOf(before);
    if (query.before === undefined) return undefined;
  }
  if (limit !== null) {
    const n = countOf(limit);
    if (n === undefined) return undefined;
    query.limit = Math.min(n, MAX_HISTORY_PAGE);
  }
  if (sheet !== null) {
    if (sheet === '' || sheet.length > 256) return undefined;
    query.sheet = sheet;
  }
  if (range !== null) {
    if (sheet === null) return undefined;
    query.range = rangeOf(range);
    if (query.range === undefined) return undefined;
  }
  return query;
}

/**
 * The file's history (packages/core/src/history.ts), for anyone who may open it: the account
 * with access, or a guest of its link.
 */
async function history({ request, env, db, params }: Context): Promise<Response> {
  const fileId = params[0] ?? '';
  const identity = await identityFor(request, db, fileId);
  if (identity === 'signed_out') return refuse(401, 'signed_out');
  if (identity === 'no_access') return refuse(404, 'not_found');
  const query = historyQueryOf(new URL(request.url));
  if (query === undefined) return refuse(400, 'invalid_request');
  const room = roomOf(env, fileId);
  for (let step = 0; step < HISTORY_STEPS; step++) {
    const answer = await room.history(query);
    if ('page' in answer) return json(await withBrands(db, answer.page));
  }
  return refuse(503, 'unavailable', { 'Retry-After': '1' });
}

/**
 * The page, with each change of an agent known to be Claude's or ChatGPT's marked so (decision
 * 0019). An agent link, a revoked connection or any other agent is marked as nothing.
 */
async function withBrands(db: D1Database, page: HistoryPage): Promise<HistoryPage> {
  const ids = [
    ...new Set(
      page.entries.flatMap(({ author }) =>
        author.id.startsWith('agent:') ? [author.id.slice('agent:'.length)] : [],
      ),
    ),
  ];
  if (ids.length === 0) return page;
  const { results } = await db
    .prepare(
      `SELECT id, brand FROM agent_connections
       WHERE brand IS NOT NULL AND id IN (${ids.map((_, i) => `?${i + 1}`).join(', ')})`,
    )
    .bind(...ids)
    .all<{ id: string; brand: AgentBrand }>();
  const brands = new Map(results.map((row) => [`agent:${row.id}`, row.brand]));
  return {
    ...page,
    entries: page.entries.map((entry) => {
      const brand = brands.get(entry.author.id);
      return brand === undefined ? entry : { ...entry, brand };
    }),
  };
}

// ---- The room's WebSocket ----

/** A WebSocket that says only why it may not open the file, then closes. */
function deniedSocket(reason: 'signed_out' | 'no_access'): Response {
  const pair = new WebSocketPair();
  pair[1].accept();
  pair[1].send(JSON.stringify({ type: 'denied', reason }));
  pair[1].close(CLOSE.denied, reason);
  return new Response(null, { status: 101, webSocket: pair[0] });
}

async function socket({ request, env, db, params }: Context): Promise<Response> {
  if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
    return refuse(426, 'upgrade_required', { Upgrade: 'websocket' });
  }
  // A page of another site may open a WebSocket here with this site's cookies: refused.
  const refused = refuseOtherOrigins(request);
  if (refused !== undefined) return refused;
  const fileId = params[0] ?? '';
  const identity = await identityFor(request, db, fileId);
  if (typeof identity === 'string') return deniedSocket(identity);
  const headers = new Headers({
    Upgrade: 'websocket',
    [IDENTITY_HEADER]: JSON.stringify(identity),
  });
  return roomOf(env, fileId).fetch(new Request(request.url, { headers }));
}

// ---- Sharing ----

type Person = { email: string; role: 'view' | 'edit'; pending: boolean };

async function sharingOf(db: D1Database, fileId: string, owner: boolean) {
  const [ownerRow, people, links] = await db.batch([
    db
      .prepare(
        'SELECT accounts.email FROM files JOIN accounts ON accounts.id = files.owner_id WHERE files.id = ?1',
      )
      .bind(fileId),
    db
      .prepare(
        `SELECT accounts.email, file_access.role, 0 AS pending FROM file_access
         JOIN accounts ON accounts.id = file_access.account_id WHERE file_access.file_id = ?1
         UNION ALL
         SELECT email, role, 1 AS pending FROM invitations WHERE file_id = ?1
         ORDER BY email`,
      )
      .bind(fileId),
    db
      .prepare(
        'SELECT role, enabled FROM links WHERE file_id = ?1 ORDER BY created_at DESC LIMIT 1',
      )
      .bind(fileId),
  ]);
  const ownerEmail = (ownerRow?.results[0] as { email: string } | undefined)?.email ?? '';
  const linkRow = links?.results[0] as { role: 'view' | 'edit'; enabled: number } | undefined;
  return {
    owner: ownerEmail,
    people: (
      (people?.results ?? []) as { email: string; role: 'view' | 'edit'; pending: number }[]
    ).map((row): Person => ({ email: row.email, role: row.role, pending: row.pending === 1 })),
    // Only the owner sees the link's setting, as only the owner changes it.
    ...(owner
      ? {
          link:
            linkRow === undefined ? null : { enabled: linkRow.enabled === 1, role: linkRow.role },
        }
      : {}),
  };
}

async function sharing(context: Context): Promise<Response> {
  const found = await withRole(context, ANY);
  if (found instanceof Response) return found;
  return json(await sharingOf(context.db, found.fileId, found.role === 'owner'));
}

/** Tells the room what some of its connections may now do. */
function tellRoom(context: Context, fileId: string, audience: Audience, role: Role | null) {
  return roomOf(context.env, fileId).setAccess(audience, role);
}

async function invite(context: Context): Promise<Response> {
  const body = await readBody(context.request);
  if (body instanceof Response) return body;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  const email = normalEmail(body['email']);
  if (email === undefined || email === found.account.email) return refuse(400, 'invalid_email');
  const role = shareRoleOf(body['role']);
  if (role === undefined) return refuse(400, 'invalid_role');
  const { db } = context;
  const now = Date.now();
  const invited = await db
    .prepare('SELECT id FROM accounts WHERE email = ?1')
    .bind(email)
    .first<{ id: string }>();
  if (invited === null) {
    // No account yet: the access waits for one (src/files/access.ts claims it).
    await db
      .prepare(
        `INSERT INTO invitations (file_id, email, role, invited_by, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (file_id, email) DO UPDATE SET role = excluded.role`,
      )
      .bind(found.fileId, email, role, found.account.id, now)
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO file_access (file_id, account_id, role, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (file_id, account_id) WHERE account_id IS NOT NULL
         DO UPDATE SET role = excluded.role`,
      )
      .bind(found.fileId, invited.id, role, now)
      .run();
    await tellRoom(context, found.fileId, { account: invited.id }, role);
  }
  return json(await sharingOf(db, found.fileId, true));
}

async function access(context: Context): Promise<Response> {
  const body = await readBody(context.request);
  if (body instanceof Response) return body;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  const email = normalEmail(body['email']);
  if (email === undefined) return refuse(400, 'invalid_email');
  const role = body['role'] === null ? null : shareRoleOf(body['role']);
  if (role === undefined) return refuse(400, 'invalid_role');
  const { db } = context;
  const account = await db
    .prepare('SELECT id FROM accounts WHERE email = ?1')
    .bind(email)
    .first<{ id: string }>();
  await db.batch(
    role === null
      ? [
          db
            .prepare(
              'DELETE FROM file_access WHERE file_id = ?1 AND account_id = (SELECT id FROM accounts WHERE email = ?2)',
            )
            .bind(found.fileId, email),
          db
            .prepare('DELETE FROM invitations WHERE file_id = ?1 AND email = ?2')
            .bind(found.fileId, email),
        ]
      : [
          db
            .prepare(
              'UPDATE file_access SET role = ?3 WHERE file_id = ?1 AND account_id = (SELECT id FROM accounts WHERE email = ?2)',
            )
            .bind(found.fileId, email, role),
          db
            .prepare('UPDATE invitations SET role = ?3 WHERE file_id = ?1 AND email = ?2')
            .bind(found.fileId, email, role),
        ],
  );
  if (account !== null) await tellRoom(context, found.fileId, { account: account.id }, role);
  return json(await sharingOf(db, found.fileId, true));
}

/**
 * The link's address on the app's site, as a path: the token is in the hash, which a browser
 * never sends to a server. A path, as the origin this request was made at (behind a proxy, on
 * a custom domain) may not be the page's.
 */
function linkPath(token: string): string {
  return `/#/link/${token}`;
}

async function makeToken(
  context: Context,
  fileId: string,
  accountId: string,
  role: 'view' | 'edit',
  enabled: boolean,
) {
  const token = randomToken();
  await context.db
    .prepare(
      `INSERT INTO links (id, token_hash, file_id, role, enabled, created_by, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(
      crypto.randomUUID(),
      await sha256Hex(token),
      fileId,
      role,
      enabled ? 1 : 0,
      accountId,
      Date.now(),
    )
    .run();
  return token;
}

async function link(context: Context): Promise<Response> {
  const body = await readBody(context.request);
  if (body instanceof Response) return body;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  const role = shareRoleOf(body['role']);
  if (role === undefined) return refuse(400, 'invalid_role');
  if (typeof body['enabled'] !== 'boolean') return refuse(400, 'invalid_request');
  const enabled = body['enabled'];
  const { db } = context;
  const updated = await db
    .prepare('UPDATE links SET role = ?2, enabled = ?3 WHERE file_id = ?1')
    .bind(found.fileId, role, enabled ? 1 : 0)
    .run();
  let token: string | undefined;
  // Turned on for the first time: the link is made, and its address shown once.
  if (updated.meta.changes === 0 && enabled) {
    token = await makeToken(context, found.fileId, found.account.id, role, true);
  }
  await tellRoom(context, found.fileId, { links: true }, enabled ? role : null);
  return json({
    ...(await sharingOf(db, found.fileId, true)),
    ...(token === undefined ? {} : { path: linkPath(token) }),
  });
}

async function linkToken(context: Context): Promise<Response> {
  const refused = refuseOtherOrigins(context.request);
  if (refused !== undefined) return refused;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  const current = await context.db
    .prepare('SELECT role, enabled FROM links WHERE file_id = ?1 LIMIT 1')
    .bind(found.fileId)
    .first<{ role: 'view' | 'edit'; enabled: number }>();
  if (current === null) return refuse(404, 'not_found');
  const token = await makeToken(
    context,
    found.fileId,
    found.account.id,
    current.role,
    current.enabled === 1,
  );
  return json({ path: linkPath(token) });
}

async function revokeLink(context: Context): Promise<Response> {
  const refused = refuseOtherOrigins(context.request);
  if (refused !== undefined) return refused;
  const found = await withRole(context, OWNER);
  if (found instanceof Response) return found;
  await context.db.prepare('DELETE FROM links WHERE file_id = ?1').bind(found.fileId).run();
  await tellRoom(context, found.fileId, { links: true }, null);
  return json(await sharingOf(context.db, found.fileId, true));
}

function guestCookie(fileId: string, token: string, maxAgeMs: number): string {
  return `${guestCookieName(fileId)}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

async function openLink({ request, db }: Context): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const wait = await overLimit(db, `link:ip:${clientAddress(request)}`, OPEN_LIMIT, Date.now());
  if (wait !== undefined) {
    return json({ error: 'too_many_requests', retryAfter: wait }, 429, {
      'Retry-After': `${wait}`,
    });
  }
  const token = body['token'];
  if (typeof token !== 'string' || token === '') return refuse(400, 'invalid_request');
  const name = nameOf(body['name'], MAX_GUEST_NAME);
  if (name === undefined) return refuse(400, 'invalid_name');
  const found = await db
    .prepare(
      `SELECT links.id AS link_id, links.role, files.id, files.name FROM links
       JOIN files ON files.id = links.file_id
       WHERE links.token_hash = ?1 AND links.enabled = 1`,
    )
    .bind(await sha256Hex(token))
    .first<{ link_id: string; role: 'view' | 'edit'; id: string; name: string }>();
  // A link turned off, removed or never made: the same answer.
  if (found === null) return refuse(404, 'not_found');

  const now = Date.now();
  const guest = randomToken();
  const guestId = `guest:${crypto.randomUUID()}`;
  const previous = cookie(request, guestCookieName(found.id));
  await db.batch([
    db.prepare('DELETE FROM guests WHERE expires_at <= ?1').bind(now),
    // A browser is one guest of a file at a time: opening a link again replaces it.
    db
      .prepare('DELETE FROM guests WHERE token_hash = ?1')
      .bind(previous === undefined ? '' : await sha256Hex(previous)),
    db
      .prepare(
        `INSERT INTO guests (token_hash, id, link_id, file_id, name, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        await sha256Hex(guest),
        guestId,
        found.link_id,
        found.id,
        name,
        now,
        now + GUEST_LIFETIME,
      ),
  ]);
  return json(
    {
      file: { id: found.id, name: found.name },
      role: found.role,
      author: { id: guestId, name },
    },
    200,
    { 'Set-Cookie': guestCookie(found.id, guest, GUEST_LIFETIME) },
  );
}
