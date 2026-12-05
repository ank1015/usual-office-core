// How often something may be done: a count per key, in fixed windows, kept in D1 so that it
// holds across every Worker that answers.

export type Limit = { max: number; windowMs: number };

/**
 * Counts one more for `key`. Gives the seconds to wait when that is over the limit, else
 * undefined. One statement, so that requests at the same time cannot both slip under it.
 */
export async function overLimit(
  db: D1Database,
  key: string,
  { max, windowMs }: Limit,
  now: number,
): Promise<number | undefined> {
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT (key) DO UPDATE SET
         count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(key, now, now - windowMs)
    .first<{ count: number; window_start: number }>();
  if (row === null || row.count <= max) return undefined;
  return Math.max(1, Math.ceil((row.window_start + windowMs - now) / 1000));
}

/** Forgets windows that have ended, so the table does not grow. */
export async function forgetEnded(db: D1Database, longestWindowMs: number, now: number) {
  await db
    .prepare('DELETE FROM rate_limits WHERE window_start <= ?1')
    .bind(now - longestWindowMs)
    .run();
}
