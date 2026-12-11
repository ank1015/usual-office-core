// JSON serialization for values crossing the JS ↔ wasm boundary: matches serde_wasm_bindgen's
// handling of explicit `undefined` properties (as `null`) and lone UTF-16 surrogates (as U+FFFD).
const unsetAsNull = (_key: string, value: unknown) => (value === undefined ? null : value);
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const wellFormed = (key: string, value: unknown) =>
  typeof value === 'string' ? value.replace(loneSurrogate, '\uFFFD') : unsetAsNull(key, value);

export function toJson(value: unknown): string {
  const json = JSON.stringify(value, unsetAsNull);
  return /\\u[dD][89a-fA-F]/.test(json) ? JSON.stringify(value, wellFormed) : json;
}

export function parseJson<T>(raw: string): T {
  return JSON.parse(raw) as T;
}

/** Concatenates binary payloads into one buffer with each slice's byte length. */
export function packBinaries(parts: Uint8Array[]): { data: Uint8Array; lengths: Uint32Array } {
  const lengths = Uint32Array.from(parts, (part) => part.length);
  const data = new Uint8Array(lengths.reduce((sum, length) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return { data, lengths };
}

/**
 * Serializes operations that carry sideband `Uint8Array` payloads (or `{ asset: sha256 }` refs
 * resolved via `resolveAsset`) as `{ "$bytes": index }` beside one packed buffer, replacing lone
 * UTF-16 surrogates with U+FFFD and omitting `undefined`.
 */
export function opsToJsonWithBinaries(
  input: unknown,
  resolveAsset?: (id: string) => Uint8Array | undefined,
): {
  json: string;
  data: Uint8Array;
  lengths: Uint32Array;
  binaries: Uint8Array[];
} {
  const binaries: Uint8Array[] = [];
  const json = JSON.stringify(input, (key, value: unknown) => {
    if (value instanceof Uint8Array) {
      binaries.push(value);
      return { $bytes: binaries.length - 1 };
    }
    if (
      key === 'bytes' &&
      resolveAsset !== undefined &&
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      'asset' in value &&
      typeof (value as { asset: unknown }).asset === 'string' &&
      !('$bytes' in value)
    ) {
      const resolved = resolveAsset((value as { asset: string }).asset);
      if (resolved !== undefined) {
        binaries.push(resolved);
        return { $bytes: binaries.length - 1 };
      }
    }
    if (typeof value === 'string') return value.replace(loneSurrogate, '\uFFFD');
    return value;
  });
  return { json, ...packBinaries(binaries), binaries };
}
