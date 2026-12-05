// The keys of preview links (`page.preview()` in a script, made in src/mcp/run.ts): random, good
// for an hour, for one page of one file, read only. Made only after the agent was found to be
// allowed to read the file, and kept with the agent that made it (its `deviceOf`), whose access
// is checked again each time the link is opened (route.ts); the browser needs no account. Kept
// as SHA-256 hashes, as every token is.

import { randomToken, sha256Hex } from '../crypto.ts';

/** How long a key opens its page. */
export const KEY_LIFETIME = 60 * 60_000;

/** What a key shows: a page (its tab's ID) of a file. */
export type RenderTarget = { file: string; page: string };

/** A key is `randomToken()`'s: 32 bytes as URL-safe base64. Anything else is no key. */
const KEY = /^[A-Za-z0-9_-]{43}$/;

/**
 * A new key for `target`, made by `actor` (the agent's `deviceOf`), good until an hour from
 * `now`: the key, and when it ends (milliseconds since 1970). Keys past their time go.
 */
export async function makeRenderKey(
  db: D1Database,
  target: RenderTarget,
  actor: string,
  now = Date.now(),
): Promise<{ key: string; expires: number }> {
  const key = randomToken();
  const expires = now + KEY_LIFETIME;
  await db.batch([
    db.prepare('DELETE FROM render_keys WHERE expires_at <= ?1').bind(now),
    db
      .prepare(
        'INSERT INTO render_keys (key_hash, file_id, page_id, expires_at, actor) VALUES (?1, ?2, ?3, ?4, ?5)',
      )
      .bind(await sha256Hex(key), target.file, target.page, expires, actor),
  ]);
  return { key, expires };
}

/** What `key` shows, and the agent that made it, if it is one and still good at `now`. */
export async function renderTarget(
  db: D1Database,
  key: string,
  now = Date.now(),
): Promise<(RenderTarget & { actor: string }) | undefined> {
  if (!KEY.test(key)) return undefined;
  const row = await db
    .prepare(
      'SELECT file_id, page_id, actor FROM render_keys WHERE key_hash = ?1 AND expires_at > ?2',
    )
    .bind(await sha256Hex(key), now)
    .first<{ file_id: string; page_id: string; actor: string }>();
  return row === null ? undefined : { file: row.file_id, page: row.page_id, actor: row.actor };
}
