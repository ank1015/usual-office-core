// The page's storage, set by its first editor: the session keeps one per page.

import type { Author, Storage } from './options.ts';

const MEMORY = 'usual-office-embed-memory-';
/** How often a page says its memory database is in use, and how long until another may delete
 * it: a closed page's is deleted by the next page that starts. */
const BEAT = 10_000;
const STALE = 60_000;

let chosen: { key: string; ready: Promise<void> } | undefined;

/** Configures the session for `storage` and `author`, once per page. */
export function useStorage(storage: Storage = 'memory', author?: Author): Promise<void> {
  const key = typeof storage === 'string' ? storage : 'remote';
  if (chosen) {
    if (chosen.key !== key)
      throw new Error(`This page's editors keep workbooks in ${chosen.key}, not ${key}.`);
    return chosen.ready;
  }
  chosen = { key, ready: configureFor(storage, author) };
  return chosen.ready;
}

async function configureFor(storage: Storage, author: Author | undefined): Promise<void> {
  const [{ configure, withLocalCache }, { indexedDbBackend }, { currentAuthor, revokeImageUrls }] =
    await Promise.all([
      import('@usual-office/session'),
      import('@usual-office/session/indexeddb'),
      import('@usual-office/editor'),
    ]);
  let name = 'usual-office-embed';
  if (storage === 'memory') {
    name = MEMORY + crypto.randomUUID();
    keepAlive(name);
    void sweep(name);
  }
  const local = indexedDbBackend({ name });
  configure({
    backend: typeof storage === 'string' ? local : withLocalCache(storage.remote, local),
    authorName: () => author?.name ?? currentAuthor(),
    ...(author?.id !== undefined && { authorId: () => author.id ?? '' }),
    assetsReleased: (live) => void revokeImageUrls(live),
  });
}

function keepAlive(name: string) {
  const beat = () => {
    try {
      localStorage.setItem(name, String(Date.now()));
    } catch {
      // No storage to say it in: the database is left, as a closed page's would be.
    }
  };
  beat();
  setInterval(beat, BEAT);
  // Said gone as the page goes, so the next page deletes it at once.
  addEventListener('pagehide', () => {
    try {
      localStorage.setItem(name, '0');
    } catch {
      // As above.
    }
  });
}

/** Deletes the memory databases of pages no longer open. */
async function sweep(own: string) {
  const all = await indexedDB.databases?.().catch(() => []);
  for (const { name } of all ?? []) {
    if (!name?.startsWith(MEMORY) || name === own) continue;
    let seen = 0;
    try {
      seen = Number(localStorage.getItem(name) ?? 0);
    } catch {
      continue;
    }
    if (Date.now() - seen < STALE) continue;
    indexedDB.deleteDatabase(name);
    try {
      localStorage.removeItem(name);
    } catch {
      // Removed next time.
    }
  }
}
