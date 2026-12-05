// The agents a person has connected (OAuth grants, and agent tokens they made: decision 0032),
// as the person sees, makes and stops them:
//
//   GET  /api/agents                {agents: [{id, name, kind, connectedAt, lastUsedAt}]}, newest
//                                   first; `kind` is `oauth` or `token`
//   POST /api/agents/tokens/create  {name?}: {agent, token, endpoint}, 201; the token is given
//                                   only here, once: only its hash is kept
//   POST /api/agents/revoke         {id}: stops it at once (its row goes; then its grant in KV)
//
// The provider's grants and tokens are in KV, which is read from a copy near each request and
// can lag. So the row here is what says an agent may act: every request to /mcp checks it.

import type { AgentBrand } from '@usual-office/core/protocol';

import { randomToken, sha256Hex } from '../crypto.ts';
import type { Env } from '../env.ts';
import { TOKEN_PREFIX } from '../mcp/actor.ts';
import { failure, json, readBody } from '../http.ts';
import { type GrantProps, serversFor } from './server.ts';
import { signedIn } from './session.ts';

/** An https client ID is a metadata document's, shared by every install of the client. */
function isMetadataDocument(clientId: string): boolean {
  return clientId.startsWith('https://');
}

/** A new connection, for a grant about to be made; for a registered client, it replaces theirs. */
export async function addConnection(
  db: D1Database,
  accountId: string,
  clientId: string,
  clientName: string,
  /** Claude's or ChatGPT's for sure (`brand.ts`), or neither. */
  brand: AgentBrand | undefined,
): Promise<GrantProps> {
  const id = crypto.randomUUID();
  const insert = db
    .prepare(
      `INSERT INTO agent_connections (id, account_id, client_id, client_name, created_at, brand)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(id, accountId, clientId, clientName.slice(0, 200), Date.now(), brand ?? null);
  // The provider revokes a registered client's earlier grants for the person when it makes the
  // new one (not a metadata document client's, which may be another device's): so go their rows.
  const replaced = isMetadataDocument(clientId)
    ? []
    : [
        db
          .prepare('DELETE FROM agent_connections WHERE account_id = ?1 AND client_id = ?2')
          .bind(accountId, clientId),
      ];
  await db.batch([...replaced, insert]);
  return { connection: id };
}

/** Forgets a connection that was never granted (completing the authorization failed). */
export async function dropConnection(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM agent_connections WHERE id = ?1').bind(id).run();
}

type AgentRow = {
  id: string;
  client_name: string;
  created_at: number;
  last_used_at: number | null;
  is_token: 0 | 1;
};

function shown(row: AgentRow) {
  return {
    id: row.id,
    name: row.client_name,
    kind: row.is_token === 1 ? 'token' : 'oauth',
    connectedAt: row.created_at,
    lastUsedAt: row.last_used_at,
  };
}

export async function listAgents(request: Request, _env: Env, db: D1Database): Promise<Response> {
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const { results } = await db
    .prepare(
      `SELECT id, client_name, created_at, last_used_at, token_hash IS NOT NULL AS is_token
       FROM agent_connections WHERE account_id = ?1 ORDER BY created_at DESC`,
    )
    .bind(account.id)
    .all<AgentRow>();
  return json({ agents: results.map(shown) });
}

/** What a token's changes are credited to when the person names it nothing. */
const DEFAULT_TOKEN_NAME = 'Agent';

/** An agent token (decision 0032): a connection, made here rather than by OAuth. */
export async function createToken(request: Request, _env: Env, db: D1Database): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const given = body['name'] ?? '';
  if (typeof given !== 'string' || given.trim().length > 100)
    return failure(400, 'invalid_request');
  const name = given.trim() === '' ? DEFAULT_TOKEN_NAME : given.trim();
  const token = `${TOKEN_PREFIX}${randomToken()}`;
  const row: AgentRow = {
    id: crypto.randomUUID(),
    client_name: name,
    created_at: Date.now(),
    last_used_at: null,
    is_token: 1,
  };
  await db
    .prepare(
      `INSERT INTO agent_connections (id, account_id, client_id, client_name, created_at, token_hash)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    // Its own client ID, which no OAuth client has, so that no grant replaces it.
    .bind(row.id, account.id, `token:${row.id}`, name, row.created_at, await sha256Hex(token))
    .run();
  const endpoint = `${new URL(request.url).origin}/mcp`;
  return json({ agent: shown(row), token, endpoint }, 201);
}

export async function revokeAgent(request: Request, env: Env, db: D1Database): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const account = await signedIn(request, db);
  if (account === undefined) return failure(401, 'signed_out');
  const id = body['id'];
  if (typeof id !== 'string') return failure(400, 'invalid_request');
  const removed = await db
    .prepare(
      `DELETE FROM agent_connections WHERE id = ?1 AND account_id = ?2
       RETURNING token_hash IS NOT NULL AS is_token`,
    )
    .bind(id, account.id)
    .first<{ is_token: 0 | 1 }>();
  if (removed === null) return failure(404, 'not_found');
  // Refused already (the row is gone); its grant and tokens are removed too, so it cannot
  // refresh, and KV does not keep them until they expire. An agent token has none.
  if (removed.is_token === 0 && env.OAUTH_KV !== undefined) {
    const oauth = serversFor(new URL(request.url).origin).authorization.getOAuthApi(env);
    let cursor: string | undefined;
    do {
      const page = await oauth.listUserGrants(account.id, cursor === undefined ? {} : { cursor });
      for (const grant of page.items) {
        if ((grant.metadata as Partial<GrantProps> | undefined)?.connection === id) {
          await oauth.revokeGrant(grant.id, account.id);
        }
      }
      cursor = page.cursor;
    } while (cursor !== undefined);
  }
  return json({ ok: true });
}
