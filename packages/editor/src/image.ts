import type { ImageFormat } from '@usual-office/core/docs';

import type { AssetStore } from '@usual-office/core';

// The asset stores of the workbooks the page's editors have open (`showAssets`). Shared by every
// editor on the page: an asset's ID is its bytes' hash, so any store that has it serves it.
const stores = new Set<AssetStore>();

/** Draws pictures from `store`'s bytes while the answer is not called: each editor's session's
 * store, while it is shown. */
export function showAssets(store: AssetStore): () => void {
  stores.add(store);
  return () => {
    stores.delete(store);
    // Pictures no open workbook has are let go.
    revokeImageUrls(new Set([...stores].flatMap((s) => s.ids())));
  };
}

/**
 * An asset's bytes from any workbook the page's editors have open, for drawing a picture where
 * its workbook is not at hand. An asset's ID is the SHA-256 of its bytes, so every store that
 * has it has the same bytes.
 */
function openAssetBytes(asset: string): Uint8Array<ArrayBuffer> | undefined {
  for (const store of stores) {
    const bytes = store.get(asset);
    if (bytes) return bytes;
  }
  return undefined;
}

export const IMAGE_MIME: Record<ImageFormat, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};

const MAX_BLOB_URLS = 256;
/** Cached revocable `blob:` URLs (or fallback `data:` URLs when `createObjectURL` is absent). */
// Shared by every editor on the page: kept by asset, which is content.
const objectUrls = new Map<string, { asset: string; url: string; blob: boolean }>();

function canCreateObjectUrl(): boolean {
  return (
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof Blob !== 'undefined'
  );
}

/**
 * A revocable `blob:` URL for an asset of a workbook this page has open, by MIME type and asset
 * ID, cached and
 * bounded so repeated renders never re-encode base64 on the main thread.
 */
export function blobUrlForAsset(mime: string, asset: string): string {
  const key = mime + ' ' + asset;
  const known = objectUrls.get(key);
  if (known !== undefined) {
    // Refresh LRU order.
    objectUrls.delete(key);
    objectUrls.set(key, known);
    return known.url;
  }
  const bytes = openAssetBytes(asset);
  if (bytes === undefined) return `data:${mime};base64,`;
  let url: string;
  let blob = false;
  if (canCreateObjectUrl()) {
    url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    blob = true;
  } else {
    url = `data:${mime};base64,${base64(bytes)}`;
  }
  while (objectUrls.size >= MAX_BLOB_URLS) {
    const oldest = objectUrls.entries().next().value;
    if (!oldest) break;
    const [oldKey, entry] = oldest;
    objectUrls.delete(oldKey);
    if (entry.blob) URL.revokeObjectURL(entry.url);
  }
  objectUrls.set(key, { asset, url, blob });
  return url;
}

/**
 * Revokes cached `blob:` URLs. When `keepAssetIds` is provided, URLs whose asset ID is in the
 * set are kept; otherwise every cached URL is revoked and cleared.
 */
export function revokeImageUrls(keepAssetIds?: ReadonlySet<string>): number {
  let revoked = 0;
  for (const [key, entry] of objectUrls) {
    if (keepAssetIds?.has(entry.asset)) continue;
    objectUrls.delete(key);
    if (entry.blob) URL.revokeObjectURL(entry.url);
    revoked++;
  }
  return revoked;
}

/**
 * A picture as a cached revocable `blob:` URL, from the bytes of the asset it names
 * (CHANGE-ASSET-001), which its workbook's asset store was given when the workbook was opened or
 * the picture added. Without them, an empty image, which fails to load as a broken one does.
 */
export function dataUrlForImage({ format, asset }: { format: ImageFormat; asset: string }) {
  return blobUrlForAsset(IMAGE_MIME[format], asset);
}

/** Inline `data:` URL for external clipboard HTML where `blob:` URLs cannot be read cross-app. */
export function inlineDataUrlForImage({ format, asset }: { format: ImageFormat; asset: string }) {
  const mime = IMAGE_MIME[format];
  const bytes = openAssetBytes(asset);
  if (bytes === undefined) return `data:${mime};base64,`;
  return `data:${mime};base64,${base64(bytes)}`;
}

/** A picture's bytes as the engine keeps them: base64. */
export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}
