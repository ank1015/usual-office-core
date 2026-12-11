// One asset store per workbook this page has open (CHANGE-ASSET-001): its tabs' engines are
// opened with it, so each picture's bytes are kept once, and closing the workbook lets them go.

import { AssetStore } from '@usual-office/core';

const stores = new Map<string, AssetStore>();

/** The asset store of a workbook: its engines share it, and its pictures are kept from it. */
export function workbookAssets(book: string): AssetStore {
  let store = stores.get(book);
  if (!store) {
    store = new AssetStore();
    stores.set(book, store);
  }
  return store;
}

/** Lets go of a workbook's asset bytes, when the page closes it. */
export function dropWorkbookAssets(book: string): void {
  stores.get(book)?.clear();
  stores.delete(book);
}

/** Lets go of the asset bytes of every workbook but these. */
export function retainWorkbookAssets(books: Iterable<string>): void {
  const keep = new Set(books);
  for (const book of [...stores.keys()]) if (!keep.has(book)) dropWorkbookAssets(book);
}

/**
 * An asset's bytes from any workbook this page has open, for drawing a picture where its
 * workbook is not at hand. An asset's ID is the SHA-256 of its bytes, so every store that has
 * it has the same bytes.
 */
export function openAssetBytes(asset: string): Uint8Array<ArrayBuffer> | undefined {
  for (const store of stores.values()) {
    const bytes = store.get(asset);
    if (bytes) return bytes;
  }
  return undefined;
}
