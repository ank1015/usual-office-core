// Who is asking, and what they may do with a file: the signed-in account (the session cookie of
// src/auth.ts), or a guest who opened one of the file's links (its own cookie), against the
// file's owner, its access and its links in D1.

import { sha256Hex } from '../crypto.ts';
import { cookie } from '../http.ts';
import type { Identity, Role } from '../rooms/identity.ts';
import { SESSION_COOKIE } from '../auth.ts';

export type Account = { id: string; email: string };

/** The account whose session the request's cookie is, if it has not ended. */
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
  if (row === null) return undefined;
  await claimInvitations(db, row);
  return row;
}

/**
 * Invitations to the account's address, made before it had an account, become its access. Done
 * whenever the account is found, so it holds however the account was made.
 */
async function claimInvitations(db: D1Database, account: Account): Promise<void> {
  const waiting = await db
    .prepare('SELECT 1 FROM invitations WHERE email = ?1 LIMIT 1')
    .bind(account.email)
    .first();
  if (waiting === null) return;
  await db.batch([
    db
      .prepare(
        `INSERT INTO file_access (file_id, account_id, role, created_at)
         SELECT invitations.file_id, ?1, invitations.role, invitations.created_at
         FROM invitations JOIN files ON files.id = invitations.file_id
         WHERE invitations.email = ?2 AND files.owner_id <> ?1
         ON CONFLICT (file_id, account_id) WHERE account_id IS NOT NULL DO NOTHING`,
      )
      .bind(account.id, account.email),
    db.prepare('DELETE FROM invitations WHERE email = ?1').bind(account.email),
  ]);
}

/** The account's role for a file: undefined when it has none (or there is no such file). */
export async function roleOf(
  db: D1Database,
  fileId: string,
  account: Account,
): Promise<Role | undefined> {
  const row = await db
    .prepare(
      `SELECT CASE WHEN files.owner_id = ?2 THEN 'owner' ELSE file_access.role END AS role
       FROM files LEFT JOIN file_access
         ON file_access.file_id = files.id AND file_access.account_id = ?2
       WHERE files.id = ?1`,
    )
    .bind(fileId, account.id)
    .first<{ role: Role | null }>();
  return row?.role ?? undefined;
}

/** The cookie a guest of a file keeps: one per file, as a browser may be a guest of several. */
export function guestCookieName(fileId: string): string {
  return `__Host-guest-${fileId}`;
}

export type Guest = { id: string; name: string; linkId: string; role: Role };

/** The guest the request is, for the file: while their link is on. */
export async function guestOf(
  request: Request,
  db: D1Database,
  fileId: string,
): Promise<Guest | undefined> {
  const token = cookie(request, guestCookieName(fileId));
  if (token === undefined || token === '') return undefined;
  const row = await db
    .prepare(
      `SELECT guests.id, guests.name, guests.link_id, links.role FROM guests
       JOIN links ON links.id = guests.link_id
       WHERE guests.token_hash = ?1 AND guests.file_id = ?2 AND guests.expires_at > ?3
         AND links.enabled = 1`,
    )
    .bind(await sha256Hex(token), fileId, Date.now())
    .first<{ id: string; name: string; link_id: string; role: 'view' | 'edit' }>();
  return row === null
    ? undefined
    : { id: row.id, name: row.name, linkId: row.link_id, role: row.role };
}

/**
 * Who the request is to the file, and what they may do: the account if it has access, else the
 * guest of one of its links; `signed_out` with neither, `no_access` when signed in without it.
 */
export async function identityFor(
  request: Request,
  db: D1Database,
  fileId: string,
): Promise<Identity | 'signed_out' | 'no_access'> {
  const account = await signedIn(request, db);
  if (account !== undefined) {
    const role = await roleOf(db, fileId, account);
    if (role !== undefined) {
      return { kind: 'account', accountId: account.id, email: account.email, role };
    }
  }
  const guest = await guestOf(request, db, fileId);
  if (guest !== undefined) {
    return {
      kind: 'guest',
      guestId: guest.id,
      linkId: guest.linkId,
      name: guest.name,
      role: guest.role,
    };
  }
  // A guest whose link was turned off or removed has no access; with no cookie at all, signed out.
  const wasGuest = (cookie(request, guestCookieName(fileId)) ?? '') !== '';
  return account === undefined && !wasGuest ? 'signed_out' : 'no_access';
}
