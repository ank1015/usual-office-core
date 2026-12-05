// Agent links: a token for one file, to view or edit it, that any MCP client can send to /mcp
// as its bearer token (`Authorization: Bearer uoa_…`), with no sign-in. Made and stopped by the
// file's owner, in the Share dialog:
//
//   GET  /api/agent-links?file=<id>    {links: [{id, role, label, createdAt, lastUsedAt}]}
//   POST /api/agent-links/create       {file, role, label?}: {link, token, endpoint}; the token
//                                      is given only here, once: only its hash is kept
//   POST /api/agent-links/revoke       {id}: stops it at once

import { randomToken, sha256Hex } from '../crypto.ts';
import type { Env } from '../env.ts';
import { failure, json, readBody } from '../http.ts';
import { signedIn } from '../oauth/session.ts';
import { LINK_PREFIX, type Role } from './actor.ts';

/** What a link's changes are credited to when its owner names it nothing. */
const DEFAULT_LABEL = 'Agent';

type LinkRow = {
  id: string;
  role: Role;
  label: string;
  created_at: number;
  last_used_at: number | null;
};

function shown(row: LinkRow) {
  return {
    id: row.id,
    role: row.role,
    label: row.label,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

async function owns(db: D1Database, file: string, accountId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS yes FROM files WHERE id = ?1 AND owner_id = ?2')
    .bind(file, accountId)
    .first('yes');
  return row !== null;
}

export async function listLinks(request: Request, _env: Env, db: D1Database): Promise<Response> {
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const file = new URL(request.url).searchParams.get('file') ?? '';
  // Not the owner, or no such file: the same answer.
  if (!(await owns(db, file, account.id))) return failure(404, 'not_found');
  const { results } = await db
    .prepare(
      `SELECT id, role, label, created_at, last_used_at FROM agent_links
       WHERE file_id = ?1 ORDER BY created_at DESC`,
    )
    .bind(file)
    .all<LinkRow>();
  return json({ links: results.map(shown) });
}

export async function createLink(request: Request, _env: Env, db: D1Database): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const { file, role } = body;
  const label = typeof body['label'] === 'string' ? body['label'].trim() : '';
  if (typeof file !== 'string' || (role !== 'view' && role !== 'edit') || label.length > 100) {
    return failure(400, 'invalid_request');
  }
  if (!(await owns(db, file, account.id))) return failure(404, 'not_found');
  const token = `${LINK_PREFIX}${randomToken()}`;
  const row: LinkRow = {
    id: crypto.randomUUID(),
    role,
    label: label === '' ? DEFAULT_LABEL : label,
    created_at: Date.now(),
    last_used_at: null,
  };
  await db
    .prepare(
      `INSERT INTO agent_links (id, token_hash, file_id, role, label, created_by, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
    .bind(row.id, await sha256Hex(token), file, row.role, row.label, account.id, row.created_at)
    .run();
  const endpoint = `${new URL(request.url).origin}/mcp`;
  return json({ link: shown(row), token, endpoint }, 201);
}

export async function revokeLink(request: Request, _env: Env, db: D1Database): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const id = body['id'];
  if (typeof id !== 'string') return failure(400, 'invalid_request');
  const removed = await db
    .prepare(
      `DELETE FROM agent_links WHERE id = ?1
       AND file_id IN (SELECT id FROM files WHERE owner_id = ?2)`,
    )
    .bind(id, account.id)
    .run();
  if (removed.meta.changes !== 1) return failure(404, 'not_found');
  return json({ ok: true });
}
