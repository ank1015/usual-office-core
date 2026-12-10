// What redraws the slides editor's parts: a change of the deck, and a face or a picture that
// finished loading.
import { useEffect, useState, useSyncExternalStore } from 'react';

import { subscribeImages } from './images.ts';
import { measureRevision, subscribeMeasures } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';

export function useDeckVersion(book: SlidesBook): number {
  return useSyncExternalStore(book.subscribe, () => book.version);
}

/** Bumped when a face or a picture finishes loading: what is drawn is drawn again. */
export function useRepaint(): number {
  const measures = useSyncExternalStore(subscribeMeasures, measureRevision);
  const [images, setImages] = useState(0);
  useEffect(() => subscribeImages(() => setImages((n) => n + 1)), []);
  return measures * 100_000 + images;
}

