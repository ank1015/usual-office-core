// Pictures' decoded bitmaps for the painter, by asset: decoded once from the deck's bytes, in
// the background; what draws is told when one is ready.
import type { Deck } from '@usual-office/core/slides';

const decoded = new WeakMap<Deck, Map<string, ImageBitmap | 'loading' | 'failed'>>();
const listeners = new Set<() => void>();

export function subscribeImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The asset's bitmap when it is decoded; else starts decoding it. */
export function imageOf(deck: Deck, asset: string): ImageBitmap | undefined {
  let images = decoded.get(deck);
  if (!images) {
    images = new Map();
    decoded.set(deck, images);
  }
  const known = images.get(asset);
  if (known instanceof ImageBitmap) return known;
  if (known) return undefined;
  const bytes = deck.assetBytes(asset);
  if (!bytes) return undefined;
  const type = deck.assets().find((a) => a.id === asset)?.type ?? '';
  images.set(asset, 'loading');
  const map = images;
  void createImageBitmap(new Blob([bytes.slice()], { type })).then(
    (bitmap) => {
      map.set(asset, bitmap);
      for (const listener of listeners) listener();
    },
    () => map.set(asset, 'failed'),
  );
  return undefined;
}
