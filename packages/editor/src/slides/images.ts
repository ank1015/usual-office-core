// Pictures' decoded bitmaps for the painter, by asset: decoded once from the deck's bytes, in
// the background; what draws is told when one is ready.
import type { Deck } from '@usual-office/core/slides';

// By deck: a picture decoded is the same in every editor that shows it.
const decoded = new WeakMap<
  Deck,
  Map<string, ImageBitmap | HTMLImageElement | 'loading' | 'failed'>
>();
const assetTypes = new WeakMap<Deck, Map<string, string>>();
const svgUrls = new WeakMap<Deck, Set<string>>();
// Shared by every editor on the page: pictures are kept by deck; one decoded is news to all.
const listeners = new Set<() => void>();

export function subscribeImages(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function mimeTypeOf(deck: Deck, asset: string): string {
  let types = assetTypes.get(deck);
  if (!types) {
    types = new Map();
    assetTypes.set(deck, types);
  }
  const cached = types.get(asset);
  if (cached !== undefined) return cached;
  // Populate/refresh once per deck (or when a newly added asset isn't cached yet).
  for (const entry of deck.assets()) types.set(entry.id, entry.type);
  return types.get(asset) ?? '';
}

/** Releases decoded ImageBitmaps and revokes SVG object URLs held for a closed deck. */
export function disposeDeckImages(deck: Deck): void {
  const urls = svgUrls.get(deck);
  if (urls) {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
    svgUrls.delete(deck);
  }
  const images = decoded.get(deck);
  if (images) {
    for (const value of images.values()) {
      if (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap) {
        value.close();
      }
    }
    images.clear();
    decoded.delete(deck);
  }
  assetTypes.delete(deck);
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
  const type = mimeTypeOf(deck, asset);
  images.set(asset, 'loading');
  const map = images;
  // `deck.assetBytes` already returns a standalone Uint8Array<ArrayBuffer> copy from WASM.
  const blob = new Blob([bytes], { type });
  // SVG does not decode as a bitmap: as an image element instead.
  const decode =
    type === 'image/svg+xml'
      ? (async () => {
          const img = new Image();
          const url = URL.createObjectURL(blob);
          let urls = svgUrls.get(deck);
          if (!urls) {
            urls = new Set();
            svgUrls.set(deck, urls);
          }
          urls.add(url);
          img.src = url;
          try {
            await img.decode();
          } catch (error) {
            URL.revokeObjectURL(url);
            urls.delete(url);
            throw error;
          }
          return img;
        })()
      : createImageBitmap(blob);
  void decode.then(
    (bitmap) => {
      // If the deck was disposed while decoding, close/discard immediately.
      if (decoded.get(deck) !== map) {
        if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) {
          bitmap.close();
        }
        return;
      }
      map.set(asset, bitmap);
      for (const listener of listeners) listener();
    },
    () => {
      if (decoded.get(deck) === map) map.set(asset, 'failed');
    },
  );
  return undefined;
}
