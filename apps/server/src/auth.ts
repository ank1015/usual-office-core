// Signing in with an email and a one-time code, sessions, and signing out.
//
//   POST /api/auth/start     {email}        sends a code to the address
//   POST /api/auth/verify    {email, code}  signs in: the account is made if new, and a session
//   GET  /api/me                            who is signed in
//   POST /api/auth/sign-out                 ends this browser's session

import { equalBytes, randomCode, randomToken, sha256Hex } from './crypto.ts';
import type { Env } from './env.ts';
import { clientAddress, cookie, failure, json, readBody, refuseOtherOrigins } from './http.ts';
import { codeSender } from './mail.ts';
import { forgetEnded, type Limit, overLimit } from './rateLimit.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long a code works. */
export const CODE_LIFETIME = 10 * MINUTE;
/** Tries at one code; at the last wrong one, it is gone. */
export const CODE_ATTEMPTS = 5;
/** How long a session lasts since it was last used. */
export const SESSION_LIFETIME = 30 * DAY;
/** A session is moved on at most once in this time, not at every request. */
const SESSION_RENEWAL = DAY;

export const LIMITS = {
  /** Codes sent to one address. */
  startPerEmail: { max: 5, windowMs: HOUR },
  /** Codes asked for from one address on the internet. */
  startPerAddress: { max: 30, windowMs: HOUR },
  /** Codes tried from one address on the internet. */
  verifyPerAddress: { max: 60, windowMs: HOUR },
} satisfies Record<string, Limit>;

const LONGEST_WINDOW = Math.max(...Object.values(LIMITS).map(({ windowMs }) => windowMs));

/** A cookie only this site's pages send, never readable by scripts, only over HTTPS. */
export const SESSION_COOKIE = '__Host-session';

function sessionCookie(token: string, maxAgeMs: number): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

const CLEARED_COOKIE = `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** An address as it is kept: trimmed and lower-cased; undefined if it is not one. */
export function normalEmail(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const email = value.trim().toLowerCase();
  if (email.length > 254) return undefined;
  // Something@something.something, with no spaces: what an address must at least be. Whether
  // it is real is for the email to find out.
  return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email) ? email : undefined;
}

function normalCode(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const code = value.replaceAll(/\s/g, '');
  return /^\d{6}$/.test(code) ? code : undefined;
}

function tooMany(seconds: number): Response {
  return failure(
    429,
    'too_many_requests',
    { retryAfter: seconds },
    { 'Retry-After': `${seconds}` },
  );
}

export async function start(request: Request, env: Env, db: D1Database): Promise<Response> {
  const sender = codeSender(env);
  if (sender === undefined) return failure(503, 'unavailable');
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const email = normalEmail(body['email']);
  if (email === undefined) return failure(400, 'invalid_email');

  const now = Date.now();
  await forgetEnded(db, LONGEST_WINDOW, now);
  const waits = [
    await overLimit(db, `start:email:${email}`, LIMITS.startPerEmail, now),
    await overLimit(db, `start:ip:${clientAddress(request)}`, LIMITS.startPerAddress, now),
  ].filter((wait) => wait !== undefined);
  if (waits.length > 0) return tooMany(Math.max(...waits));

  const id = crypto.randomUUID();
  const code = randomCode();
  await db.batch([
    db.prepare('DELETE FROM one_time_codes WHERE expires_at <= ?1').bind(now),
    db
      .prepare(
        `INSERT INTO one_time_codes (id, email, code_hash, created_at, expires_at, attempts)
         VALUES (?1, ?2, ?3, ?4, ?5, 0)
         ON CONFLICT (email) DO UPDATE SET
           id = excluded.id, code_hash = excluded.code_hash, created_at = excluded.created_at,
           expires_at = excluded.expires_at, attempts = 0`,
      )
      .bind(id, email, await sha256Hex(`${id}:${code}`), now, now + CODE_LIFETIME),
  ]);

  let delivery;
  try {
    delivery = await sender.send(email, code);
  } catch (cause) {
    // Not sent: the code is removed, so that a code no one has cannot be tried at.
    await db.prepare('DELETE FROM one_time_codes WHERE id = ?1').bind(id).run();
    throw cause;
  }
  return json(delivery.kind === 'returned' ? { ok: true, code: delivery.code } : { ok: true });
}

export async function verify(request: Request, db: D1Database): Promise<Response> {
  const body = await readBody(request);
  if (body instanceof Response) return body;
  const email = normalEmail(body['email']);
  if (email === undefined) return failure(400, 'invalid_email');
  const code = normalCode(body['code']);
  if (code === undefined) return failure(400, 'invalid_code');

  const now = Date.now();
  const wait = await overLimit(
    db,
    `verify:ip:${clientAddress(request)}`,
    LIMITS.verifyPerAddress,
    now,
  );
  if (wait !== undefined) return tooMany(wait);

  // The try is counted before the code is compared, so that tries at the same time each count.
  const row = await db
    .prepare(
      `UPDATE one_time_codes SET attempts = attempts + 1 WHERE email = ?1
       RETURNING id, code_hash, expires_at, attempts`,
    )
    .bind(email)
    .first<{ id: string; code_hash: string; expires_at: number; attempts: number }>();
  if (row === null) return failure(401, 'expired_code');
  const remove = () => db.prepare('DELETE FROM one_time_codes WHERE id = ?1').bind(row.id);
  if (row.expires_at <= now) {
    await remove().run();
    return failure(401, 'expired_code');
  }
  if (row.attempts > CODE_ATTEMPTS) {
    await remove().run();
    return failure(401, 'too_many_attempts');
  }
  const encoder = new TextEncoder();
  const matches = equalBytes(
    encoder.encode(await sha256Hex(`${row.id}:${code}`)),
    encoder.encode(row.code_hash),
  );
  if (!matches) {
    if (row.attempts >= CODE_ATTEMPTS) {
      await remove().run();
      return failure(401, 'too_many_attempts');
    }
    return failure(401, 'wrong_code', { attemptsLeft: CODE_ATTEMPTS - row.attempts });
  }
  // A code signs in once: of two right tries at the same time, only one removes it.
  const used = await remove().run();
  if (used.meta.changes !== 1) return failure(401, 'expired_code');

  const token = randomToken();
  const [, , accountResult] = await db.batch([
    db
      .prepare(
        'INSERT INTO accounts (id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO NOTHING',
      )
      .bind(crypto.randomUUID(), email, now),
    db
      .prepare(
        `INSERT INTO sessions (token_hash, account_id, created_at, expires_at)
         SELECT ?1, id, ?3, ?4 FROM accounts WHERE email = ?2`,
      )
      .bind(await sha256Hex(token), email, now, now + SESSION_LIFETIME),
    db.prepare('SELECT id, email FROM accounts WHERE email = ?1').bind(email),
  ]);
  const account = accountResult?.results[0] as { id: string; email: string } | undefined;
  if (account === undefined) throw new Error(`The account of ${email} was not made.`);
  return json({ account }, 200, { 'Set-Cookie': sessionCookie(token, SESSION_LIFETIME) });
}

export async function me(request: Request, db: D1Database): Promise<Response> {
  const token = cookie(request, SESSION_COOKIE);
  if (token === undefined || token === '') return failure(401, 'signed_out');
  const hash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT accounts.id, accounts.email, sessions.expires_at FROM sessions
       JOIN accounts ON accounts.id = sessions.account_id WHERE sessions.token_hash = ?1`,
    )
    .bind(hash)
    .first<{ id: string; email: string; expires_at: number }>();
  const now = Date.now();
  if (row === null || row.expires_at <= now) {
    if (row !== null) {
      await db.prepare('DELETE FROM sessions WHERE token_hash = ?1').bind(hash).run();
    }
    return failure(401, 'signed_out', {}, { 'Set-Cookie': CLEARED_COOKIE });
  }
  const account = { id: row.id, email: row.email };
  // Rolling: used, it lasts another 30 days, moved on once a day at most.
  if (row.expires_at - now < SESSION_LIFETIME - SESSION_RENEWAL) {
    await db
      .prepare('UPDATE sessions SET expires_at = ?2 WHERE token_hash = ?1')
      .bind(hash, now + SESSION_LIFETIME)
      .run();
    return json({ account }, 200, { 'Set-Cookie': sessionCookie(token, SESSION_LIFETIME) });
  }
  return json({ account });
}

export async function signOut(request: Request, db: D1Database): Promise<Response> {
  const refused = refuseOtherOrigins(request);
  if (refused !== undefined) return refused;
  const token = cookie(request, SESSION_COOKIE);
  if (token !== undefined && token !== '') {
    await db
      .prepare('DELETE FROM sessions WHERE token_hash = ?1')
      .bind(await sha256Hex(token))
      .run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': CLEARED_COOKIE });
}
