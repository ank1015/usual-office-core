// Asset bytes kept apart from content (CHANGE-ASSET-001), in an `AssetStore` that belongs to the
// handles given it: one workbook's tabs share one store, and nothing is shared between stores.
//
// Each engine's wasm module has its own linear memory, so an engine handle lends its instance
// the bytes it names from its store, and keeps the bytes the instance holds in its store.

import type { ImageFormat } from '../wasm-book/usual_wasm_book.js';
import { call, CoreError } from './errors.ts';
import { packBinaries } from './json.ts';

type HashAssetFn = (bytes: Uint8Array, format?: string | null) => string;

// The stateless hasher of whichever engine module was loaded first: it holds no assets.
let assetHasher: HashAssetFn | undefined;

/** Registers a loaded wasm module's stateless `hashAsset` validator and hasher. */
export function registerAssetHasher(fn: HashAssetFn): void {
  assetHasher ??= fn;
}

/** Keeps bytes already known to be `id`'s without hashing them again (internal). */
let keepKnown: (store: AssetStore, id: string, bytes: Uint8Array) => void;

/**
 * Asset bytes by asset ID: the lowercase hex SHA-256 of the bytes (CHANGE-ASSET-001). An engine
 * handle is given one when it is created or opened (`{ assets }`), or makes its own; the handles
 * of one workbook share one, so that each picture's bytes are kept once.
 */
export class AssetStore {
  #bytes = new Map<string, Uint8Array<ArrayBuffer>>();

  static {
    keepKnown = (store, id, bytes) => {
      if (!store.#bytes.has(id)) store.#bytes.set(id, new Uint8Array(bytes));
    };
  }

  /**
   * Keeps the bytes and returns their asset ID. With a format, the bytes must be an image of it,
   * up to 4 MB. Needs an engine loaded (`load`), which hashes them.
   */
  put(bytes: Uint8Array, format?: ImageFormat): string {
    const hash = assetHasher;
    if (!hash) {
      throw new CoreError(
        'invalid_state',
        'No engine is loaded; call await load() before adding asset bytes',
      );
    }
    const id = call(() => hash(bytes, format));
    keepKnown(this, id, bytes);
    return id;
  }

  /** The bytes of an asset, if this store has them. */
  get(id: string): Uint8Array<ArrayBuffer> | undefined {
    return this.#bytes.get(id);
  }

  has(id: string): boolean {
    return this.#bytes.has(id);
  }

  /** The IDs of the assets this store has. */
  ids(): string[] {
    return [...this.#bytes.keys()];
  }

  get size(): number {
    return this.#bytes.size;
  }

  /** The assets that `jsonOrIds` names (`namedAssets`) whose bytes this store has. */
  entries(
    jsonOrIds?: string | readonly string[],
  ): [asset: string, bytes: Uint8Array<ArrayBuffer>][] {
    if (jsonOrIds === undefined) return [...this.#bytes];
    const ids = typeof jsonOrIds === 'string' ? namedAssets(jsonOrIds) : jsonOrIds;
    const out: [string, Uint8Array<ArrayBuffer>][] = [];
    for (const id of ids) {
      const bytes = this.#bytes.get(id);
      if (bytes) out.push([id, bytes]);
    }
    return out;
  }

  delete(id: string): boolean {
    return this.#bytes.delete(id);
  }

  /** Lets go of every asset not in `keep`. Returns how many were let go. */
  retain(keep: Iterable<string>): number {
    const kept = new Set(keep);
    let dropped = 0;
    for (const id of this.#bytes.keys()) {
      if (!kept.has(id)) {
        this.#bytes.delete(id);
        dropped += 1;
      }
    }
    return dropped;
  }

  /** Lets go of every asset. Returns how many there were. */
  clear(): number {
    const count = this.#bytes.size;
    this.#bytes.clear();
    return count;
  }
}

/** Keeps bytes an engine instance already holds as `id` in `store`, without hashing (internal). */
export function keepAsset(store: AssetStore, id: string, bytes: Uint8Array): void {
  keepKnown(store, id, bytes);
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

/** The wasm instance surface a handle uses to share bytes with its store (internal). */
export interface AssetHolderWasm {
  keepAssets(data: Uint8Array, lengths: Uint32Array): void;
  heldAssetIds(): string[];
  missingAssetIds(): string[];
  assetBytes(id: string): Uint8Array | undefined;
}

/** Keeps the bytes a wasm instance holds in `store`; returns their IDs (internal). */
export function mirrorHeldAssets(holder: AssetHolderWasm, store: AssetStore): Set<string> {
  const held = holder.heldAssetIds();
  for (const id of held) {
    if (!store.has(id)) {
      const bytes = holder.assetBytes(id);
      if (bytes) keepKnown(store, id, bytes);
    }
  }
  return new Set(held);
}

function lend(
  holder: AssetHolderWasm,
  ids: readonly string[],
  store: AssetStore,
  lent: Set<string>,
) {
  const blobs: Uint8Array[] = [];
  const added: string[] = [];
  for (const id of ids) {
    if (lent.has(id)) continue;
    const bytes = store.get(id);
    if (bytes) {
      blobs.push(bytes);
      added.push(id);
    }
  }
  if (blobs.length === 0) return;
  const { data, lengths } = packBinaries(blobs);
  call(() => holder.keepAssets(data, lengths));
  for (const id of added) lent.add(id);
}

/** Lends a wasm instance the bytes it names and lacks from `store` (internal). */
export function lendMissingAssets(
  holder: AssetHolderWasm,
  store: AssetStore,
  lent: Set<string>,
): void {
  const missing = holder.missingAssetIds();
  if (missing.length > 0) lend(holder, missing, store, lent);
}

/** Lends a wasm instance the bytes `json` names from `store`, before it applies it (internal). */
export function lendNamedAssets(
  holder: AssetHolderWasm,
  json: string,
  store: AssetStore,
  lent: Set<string>,
): void {
  if (!json.includes('asset')) return;
  const ids = namedAssets(json);
  if (ids.length > 0) lend(holder, ids, store, lent);
}
