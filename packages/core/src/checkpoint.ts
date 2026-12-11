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

const UOCK_TEXT_DECODER = new TextDecoder();

class BinCursor {
  readonly #bytes: Uint8Array;
  #at = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  readHeader(expectedKind: number): void {
    const b = this.#bytes;
    if (
      b.byteLength < 7 ||
      b[0] !== 0x55 ||
      b[1] !== 0x4f ||
      b[2] !== 0x43 ||
      b[3] !== 0x4b ||
      ((b[4] ?? 0) | ((b[5] ?? 0) << 8)) !== 1 ||
      b[6] !== expectedKind
    ) {
      throw new Error('Invalid packed binary checkpoint header.');
    }
    this.#at = 7;
  }

  readVarUint(): number {
    let out = 0;
    let factor = 1;
    while (this.#at < this.#bytes.byteLength) {
      const byte = this.#bytes[this.#at++] ?? 0;
      out += (byte & 0x7f) * factor;
      if ((byte & 0x80) === 0) return out;
      factor *= 128;
    }
    throw new Error('Truncated varint in binary checkpoint.');
  }

  readBytes(): Uint8Array<ArrayBuffer> {
    const len = this.readVarUint();
    const end = this.#at + len;
    if (end > this.#bytes.byteLength) {
      throw new Error('Truncated bytes in binary checkpoint.');
    }
    const out = this.#bytes.slice(this.#at, end) as Uint8Array<ArrayBuffer>;
    this.#at = end;
    return out;
  }

  readStr(): string {
    const len = this.readVarUint();
    const end = this.#at + len;
    if (end > this.#bytes.byteLength) {
      throw new Error('Truncated string in binary checkpoint.');
    }
    const out = UOCK_TEXT_DECODER.decode(this.#bytes.subarray(this.#at, end));
    this.#at = end;
    return out;
  }

  readDeltaBody(): CheckpointDelta {
    const manifest = this.readBytes();
    const dirtyLen = this.readVarUint();
    const dirty = new Map<string, Uint8Array<ArrayBuffer>>();
    for (let i = 0; i < dirtyLen; i++) {
      const key = this.readStr();
      const data = this.readBytes();
      dirty.set(key, data);
    }
    const deletedLen = this.readVarUint();
    const deleted: string[] = [];
    for (let i = 0; i < deletedLen; i++) {
      deleted.push(this.readStr());
    }
    return { manifest, dirty, deleted };
  }
}

/** Decodes a single-crossing `PACKED_CHECKPOINT` (`0x01`) blob into a `CheckpointDelta`. */
export function unpackCheckpoint(bytes: Uint8Array): CheckpointDelta {
  const c = new BinCursor(bytes);
  c.readHeader(0x01);
  return c.readDeltaBody();
}

/** Decodes a single-crossing `PACKED_CHECKPOINT_BATCH` (`0x02`) blob into target deltas. */
export function unpackCheckpointBatch(
  bytes: Uint8Array,
): Array<CheckpointDelta & { target: string }> {
  const c = new BinCursor(bytes);
  c.readHeader(0x02);
  const count = c.readVarUint();
  const out: Array<CheckpointDelta & { target: string }> = [];
  for (let i = 0; i < count; i++) {
    const target = c.readStr();
    out.push({ target, ...c.readDeltaBody() });
  }
  return out;
}
