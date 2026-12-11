// Own changes kept until the log accepts them (CHANGE-LOG-011): a copy whose page closes before
// its commit is answered leaves them, and the next copy of the workbook opened commits them
// (`Session.recover`). Where they are kept is the host's: the browser's is `pageKeep()` from
// `@usual-office/session/indexeddb`.

import type { CommitNote } from '@usual-office/core/backend';
import type { Change } from '@usual-office/core/book';

/** A change a copy kept, under its key. */
export type KeptChange = { key: string; change: Change; note?: CommitNote | undefined };

export interface KeptChanges {
  /** Keeps an own change of a workbook; answers its key, or none when it could not be kept. */
  keep(book: string, change: Change, note?: CommitNote): string | undefined;
  /** Forgets a change kept: it was accepted, or dropped. */
  forget(key: string): void;
  /** Runs `use` with the changes copies no longer open left for a workbook, oldest first, while
   * no other copy takes them. */
  left(book: string, use: (kept: KeptChange[]) => Promise<void>): Promise<void>;
}

/** Changes kept in memory: nothing outlives the page, but a test can see them. */
export function memoryKeep(): KeptChanges & { readonly size: number } {
  const kept = new Map<string, KeptChange & { book: string }>();
  let order = 0;
  return {
    keep(book, change, note) {
      const key = `${book}/${String(++order).padStart(12, '0')}`;
      kept.set(key, { key, book, change, ...(note && { note }) });
      return key;
    },
    forget: (key) => void kept.delete(key),
    left: async (book, use) => use([...kept.values()].filter((k) => k.book === book)),
    get size() {
      return kept.size;
    },
  };
}
