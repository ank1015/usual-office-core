// Shared JS page-scoped asset registry across all split per-engine WASM modules
// (wasm-book, wasm-docs, wasm-sheets, wasm-canvas, wasm-slides, wasm-io).
//
// Each WASM module has its own linear memory, so page assets live once here in JS and are lent
// on demand only to the engine instances that reference them.

import type { ImageFormat } from '../wasm-book/usual_wasm_book.js';
import { call, CoreError } from './errors.ts';
import { packBinaries } from './json.ts';

type HashAssetFn = (bytes: Uint8Array, format?: string | null) => string;

const pageStore = new Map<string, Uint8Array<ArrayBuffer>>();
let assetHasher: HashAssetFn | undefined;

/** Registers a loaded WASM module's stateless `hashAsset` validator/hasher. */
export function registerAssetHasher(fn: HashAssetFn): void {
  assetHasher ??= fn;
}

/**
 * Keeps a picture's bytes for this page and returns their asset ID (CHANGE-ASSET-001): the
 * lowercase hex SHA-256 of the bytes. An operation that inserts a picture names only the asset,
 * so its bytes are added first. With a format, the bytes must be an image of it, up to 4 MB.
 */
export function addAsset(bytes: Uint8Array, format?: ImageFormat): string {
  const hash = assetHasher;
  if (!hash) {
    throw new CoreError(
      'invalid_state',
      'No WASM module is loaded; call await loadBook() or an engine loader before addAsset()',
    );
  }
  const id = call(() => hash(bytes, format));
  if (!pageStore.has(id)) {
    pageStore.set(id, new Uint8Array(bytes));
  }
  return id;
}

/** Stores already-hashed asset bytes into the shared JS page registry without re-hashing. */
export function putPageAsset(id: string, bytes: Uint8Array): void {
  if (!pageStore.has(id)) {
    pageStore.set(id, new Uint8Array(bytes));
  }
}

/** Whether the shared JS page registry currently holds bytes for `id`. */
export function hasPageAsset(id: string): boolean {
  return pageStore.has(id);
}

/** The bytes of an asset this page was given, if it was. */
export function assetBytes(asset: string): Uint8Array<ArrayBuffer> | undefined {
  return pageStore.get(asset);
}

/** Evicts all page-cached assets whose IDs are not in `keepIds`. Returns the number evicted. */
export function evictPageAssets(keepIds: readonly string[]): number {
  const keep = new Set(keepIds);
  let evicted = 0;
  for (const id of pageStore.keys()) {
    if (!keep.has(id)) {
      pageStore.delete(id);
      evicted += 1;
    }
  }
  return evicted;
}

/** Clears all page-cached assets. Returns the number cleared. */
export function clearPageAssets(): number {
  const count = pageStore.size;
  pageStore.clear();
  return count;
}

// Also in JSON written as a string within it, as an operation may carry a whole file.
const NAMED_ASSET = /\\?"asset\\?":\\?"([0-9a-f]{64})/g;

/** The asset IDs a document's or workbook's JSON (or operations) names, each once. */
export function namedAssets(json: string): string[] {
  if (!json.includes('asset')) return [];
  const ids = new Set<string>();
  for (const m of json.matchAll(NAMED_ASSET)) ids.add(m[1] as string);
  return [...ids];
}

/** The assets named by `jsonOrIds` whose bytes this page has, for a copy elsewhere (a worker). */
export function pageAssets(
  jsonOrIds: string | readonly string[],
): [asset: string, bytes: Uint8Array<ArrayBuffer>][] {
  const ids = typeof jsonOrIds === 'string' ? namedAssets(jsonOrIds) : jsonOrIds;
  const out: [asset: string, bytes: Uint8Array<ArrayBuffer>][] = [];
  for (const id of ids) {
    const bytes = pageStore.get(id);
    if (bytes) out.push([id, bytes]);
  }
  return out;
}

/** Minimal WASM instance surface used by `Document` and `Workbook` to sync with the JS registry. */
export interface AssetHolderWasm {
  keepAssets(data: Uint8Array, lengths: Uint32Array): void;
  heldAssetIds(): string[];
  missingAssetIds(): string[];
  assetBytes(id: string): Uint8Array | undefined;
}

/** Mirrors any inline/loaded asset bytes held by a WASM instance back into the JS page registry. */
export function mirrorHeldAssets(holder: AssetHolderWasm): Set<string> {
  const held = holder.heldAssetIds();
  for (const id of held) {
    if (!pageStore.has(id)) {
      const bytes = holder.assetBytes(id);
      if (bytes) pageStore.set(id, new Uint8Array(bytes));
    }
  }
  return new Set(held);
}

/** Lends any missing referenced assets from the JS page registry into a WASM instance. */
export function lendMissingAssets(holder: AssetHolderWasm, lent: Set<string>): void {
  const missing = holder.missingAssetIds();
  if (missing.length === 0) return;
  const blobs: Uint8Array[] = [];
  const addedIds: string[] = [];
  for (const id of missing) {
    if (lent.has(id)) continue;
    const bytes = pageStore.get(id);
    if (bytes) {
      blobs.push(bytes);
      addedIds.push(id);
    }
  }
  if (blobs.length === 0) return;
  const { data, lengths } = packBinaries(blobs);
  call(() => holder.keepAssets(data, lengths));
  for (const id of addedIds) lent.add(id);
}

/** Lends any assets named in `json` (that `holder` does not yet hold) from the JS page registry. */
export function lendNamedAssets(holder: AssetHolderWasm, json: string, lent: Set<string>): void {
  if (!json.includes('asset')) return;
  const ids = namedAssets(json);
  if (ids.length === 0) return;
  const blobs: Uint8Array[] = [];
  const addedIds: string[] = [];
  for (const id of ids) {
    if (lent.has(id)) continue;
    const bytes = pageStore.get(id);
    if (bytes) {
      blobs.push(bytes);
      addedIds.push(id);
    }
  }
  if (blobs.length === 0) return;
  const { data, lengths } = packBinaries(blobs);
  call(() => holder.keepAssets(data, lengths));
  for (const id of addedIds) lent.add(id);
}
