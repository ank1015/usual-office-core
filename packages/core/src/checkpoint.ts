/** Chunked binary checkpoint delta emitted by any Usual Office engine. */
export type CheckpointDelta = {
  /** Versioned binary manifest (`MAGIC = "UOCK"`). */
  manifest: Uint8Array<ArrayBuffer>;
  /** Dirty or active chunk payloads keyed by chunk ID (e.g. `s:sheet-1:b:0`, `d:g:0`, `c:f:f1`, `p:s:s1`). */
  dirty: Map<string, Uint8Array<ArrayBuffer>>;
  /** Chunk keys deleted since the previous dirty checkpoint. */
  deleted: string[];
};

export type ChunkSource = Map<string, Uint8Array> | Record<string, Uint8Array>;

/** Packs `(key, bytes)` pairs into contiguous `(keys, data, lengths)` buffers for WASM transfer. */
export function packEntries(entries: readonly (readonly [string, Uint8Array])[]): {
  keys: string[];
  data: Uint8Array<ArrayBuffer>;
  lengths: Uint32Array<ArrayBuffer>;
} {
  const keys: string[] = [];
  const lengths = new Uint32Array(entries.length);
  let total = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    keys.push(entry[0]);
    lengths[i] = entry[1].byteLength;
    total += entry[1].byteLength;
  }
  const data = new Uint8Array(total);
  let at = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry) continue;
    data.set(entry[1], at);
    at += entry[1].byteLength;
  }
  return { keys, data, lengths };
}

/** Packs a chunk map or record into contiguous `(keys, data, lengths)` buffers for WASM restore. */
export function packChunks(chunks: ChunkSource): {
  keys: string[];
  data: Uint8Array<ArrayBuffer>;
  lengths: Uint32Array<ArrayBuffer>;
} {
  const entries = chunks instanceof Map ? [...chunks.entries()] : Object.entries(chunks);
  return packEntries(entries);
}

/** Unpacks contiguous `(keys, data, lengths)` buffers from WASM into a `Map<string, Uint8Array>`. */
export function unpackEntries(
  keys: readonly string[],
  data: Uint8Array,
  lengths: Uint32Array,
): Map<string, Uint8Array<ArrayBuffer>> {
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  let at = 0;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const len = lengths[i] ?? 0;
    if (key !== undefined) {
      out.set(key, data.slice(at, at + len) as Uint8Array<ArrayBuffer>);
    }
    at += len;
  }
  return out;
}

export interface RawCheckpointDelta {
  takeManifest(): Uint8Array;
  takeDirtyKeys(): string[];
  takeDirtyData(): Uint8Array;
  takeDirtyLengths(): Uint32Array;
  takeDeleted(): string[];
  free(): void;
}

/** Consumes and frees a WASM checkpoint delta handle into a plain JS `CheckpointDelta`. */
export function consumeCheckpointDelta(raw: RawCheckpointDelta): CheckpointDelta {
  try {
    const manifest = raw.takeManifest() as Uint8Array<ArrayBuffer>;
    const keys = raw.takeDirtyKeys();
    const data = raw.takeDirtyData();
    const lengths = raw.takeDirtyLengths();
    const deleted = raw.takeDeleted();
    return {
      manifest,
      dirty: unpackEntries(keys, data, lengths),
      deleted,
    };
  } finally {
    raw.free();
  }
}
