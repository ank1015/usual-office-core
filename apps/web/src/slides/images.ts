// Pictures' decoded bitmaps for the painter, by asset: decoded once from the deck's bytes, in
// the background; what draws is told when one is ready.
import type { Deck } from '@usual-office/core/slides';

const decoded = new WeakMap<
  Deck,
  Map<string, ImageBitmap | HTMLImageElement | 'loading' | 'failed'>
>();
const listeners = new Set<() => void>();

export function subscribeImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The asset's bitmap when it is decoded; else starts decoding it. */
export function imageOf(deck: Deck, asset: string): ImageBitmap | HTMLImageElement | undefined {
  let images = decoded.get(deck);
  if (!images) {
    images = new Map();
    decoded.set(deck, images);
  }
  const known = images.get(asset);
  if (known && known !== 'loading' && known !== 'failed') return known;
  if (known) return undefined;
  const bytes = deck.assetBytes(asset);
  if (!bytes) return undefined;
  const type = deck.assets().find((a) => a.id === asset)?.type ?? '';
  images.set(asset, 'loading');
  const map = images;
  const blob = new Blob([bytes.slice()], { type });
  // SVG does not decode as a bitmap: as an image element instead.
  const decode =
    type === 'image/svg+xml'
      ? (async () => {
          const img = new Image();
          img.src = URL.createObjectURL(blob);
          await img.decode();
          return img;
        })()
      : createImageBitmap(blob);
  void decode.then(
    (bitmap) => {
      map.set(asset, bitmap);
      for (const listener of listeners) listener();
    },
    () => map.set(asset, 'failed'),
  );
  return undefined;
}
