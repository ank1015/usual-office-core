// How values travel between the client and the server: as JSON, with bytes as base64 and maps
// as their entries, so a checkpoint comes back as it went. Asset bytes travel as themselves.

const toBase64 = (bytes: Uint8Array) => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** A value as JSON; `undefined` is `null`. */
export function encode(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v: unknown) =>
    v instanceof Uint8Array ? { $bytes: toBase64(v) } : v instanceof Map ? { $map: [...v] } : v,
  );
}

/** A value from JSON; `null` is `undefined`. */
export function decode<T>(json: string): T {
  const value: unknown = JSON.parse(json, (_key, v: unknown) => {
    if (v && typeof v === 'object' && '$bytes' in v) return fromBase64(String(v.$bytes));
    if (v && typeof v === 'object' && '$map' in v) return new Map(v.$map as [unknown, unknown][]);
    return v;
  });
  return (value ?? undefined) as T;
}
