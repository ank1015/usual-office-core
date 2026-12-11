// The page's backend, chosen by its first editor: every editor on the page keeps its workbooks
// in the same one, so a workbook one made the others can open.

import type { Backend } from '@usual-office/core/backend';
import type { Author as ChangeAuthor } from '@usual-office/core/book';
import type { KeptChanges } from '@usual-office/session';

import type { Author, Storage } from './options.ts';

/** Where the page's editors keep workbooks, and how their changes not yet accepted are kept. */
export type PageStorage = { backend: Backend; keep?: KeptChanges | undefined };

let chosen: { key: string; ready: Promise<PageStorage> } | undefined;

/** The page's backend for `storage`, made by the first editor. */
export function useStorage(storage: Storage = 'memory'): Promise<PageStorage> {
  const key = typeof storage === 'string' ? storage : 'remote';
  if (chosen) {
    if (chosen.key !== key)
      throw new Error(`This page's editors keep workbooks in ${chosen.key}, not ${key}.`);
    return chosen.ready;
  }
  chosen = { key, ready: backendFor(storage) };
  return chosen.ready;
}

async function backendFor(storage: Storage): Promise<PageStorage> {
  // Only while the page is open: nothing is written anywhere.
  if (storage === 'memory') {
    const { memoryBackend } = await import('@usual-office/session/memory');
    return { backend: memoryBackend() };
  }
  const [{ withLocalCache }, { indexedDbBackend, pageKeep }] = await Promise.all([
    import('@usual-office/session'),
    import('@usual-office/session/indexeddb'),
  ]);
  const local = indexedDbBackend({ name: 'usual-office-embed' });
  return {
    backend: storage === 'indexeddb' ? local : withLocalCache(storage.remote, local),
    keep: pageKeep(),
  };
}

const AUTHOR_ID_KEY = 'usual-office.author-id';

/** The author the page's changes name: the host's, else one kept on the device. */
export function authorOf(author: Author | undefined, name: () => string): ChangeAuthor {
  let id = author?.id;
  if (id === undefined) {
    try {
      id = localStorage.getItem(AUTHOR_ID_KEY) ?? undefined;
      if (!id) {
        id = crypto.randomUUID();
        localStorage.setItem(AUTHOR_ID_KEY, id);
      }
    } catch {
      id = 'device';
    }
  }
  return { id, kind: 'person', name: author?.name ?? name() };
}
