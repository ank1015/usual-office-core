// What redraws the slides editor's parts: a change of the deck, and a face or a picture that
// finished loading.
import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import { TabActiveContext } from '../editor/ribbon/tabActive.ts';
import { subscribeImages } from './images.ts';
import { measureRevision, subscribeMeasures } from './measure.ts';
import type { SlidesBook } from './slidesBook.ts';

const noopUnsubscribe = () => undefined;
const frozenSubscribe = () => noopUnsubscribe;

function createDeckVersionReader() {
  let cache: { book: SlidesBook; version: number } | undefined;
  return (book: SlidesBook, active: boolean): number => {
    if (!active && cache?.book === book) return cache.version;
    const version = book.version;
    cache = { book, version };
    return version;
  };
}

export function useDeckVersion(book: SlidesBook): number {
  const active = useContext(TabActiveContext);
  const [read] = useState(createDeckVersionReader);
  return useSyncExternalStore(active ? book.subscribe : frozenSubscribe, () => read(book, active));
}

/** Bumped only when themes, masters, layouts, or slide-wide design change. */
export function useThemeVersion(book: SlidesBook): number {
  const getSnapshot = useCallback(() => book.themeVersion, [book]);
  return useSyncExternalStore(book.subscribe, getSnapshot);
}

/** Bumped only when comments change. */
export function useCommentsVersion(book: SlidesBook): number {
  const getSnapshot = useCallback(() => book.commentsVersion, [book]);
  return useSyncExternalStore(book.subscribe, getSnapshot);
}

/** Bumped only when the given slide's speaker notes change. */
export function useNotesVersion(book: SlidesBook, slide: string | undefined): number {
  const getSnapshot = useCallback(() => (slide ? book.notesVersion(slide) : 0), [book, slide]);
  return useSyncExternalStore(book.subscribe, getSnapshot);
}

/** Bumped when a face or a picture finishes loading: what is drawn is drawn again. */
export function useRepaint(): number {
  const measures = useSyncExternalStore(subscribeMeasures, measureRevision);
  const [images, setImages] = useState(0);
  useEffect(() => subscribeImages(() => setImages((n) => n + 1)), []);
  return measures * 100_000 + images;
}
