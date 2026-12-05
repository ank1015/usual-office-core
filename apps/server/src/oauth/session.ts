// Who is signed in, from the session cookie (src/auth.ts makes it), for the pages and routes of
// agents: the authorization page, the list of connected agents, agent links. Read only: it never
// moves the session on or clears it; `GET /api/me` does that.

import { SESSION_COOKIE } from '../auth.ts';
import { sha256Hex } from '../crypto.ts';
import { cookie } from '../http.ts';

export type Account = { id: string; email: string };

export async function signedIn(request: Request, db: D1Database): Promise<Account | undefined> {
  const token = cookie(request, SESSION_COOKIE);
  if (token === undefined || token === '') return undefined;
  const row = await db
    .prepare(
      `SELECT accounts.id, accounts.email FROM sessions
       JOIN accounts ON accounts.id = sessions.account_id
       WHERE sessions.token_hash = ?1 AND sessions.expires_at > ?2`,
    )
    .bind(await sha256Hex(token), Date.now())
    .first<Account>();
  return row ?? undefined;
}
