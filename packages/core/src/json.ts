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
