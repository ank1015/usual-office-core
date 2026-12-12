import { useSyncExternalStore } from 'react';

import type { SlidesBook } from '../slidesBook.ts';

/** Whether version history is shown in place of the tab's editor (SLIDES-TAB-002). */
export function useHistoryShown(book: SlidesBook): boolean {
  return useSyncExternalStore(book.subscribe, () => book.history);
}
