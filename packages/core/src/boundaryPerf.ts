// Imported only by the opt-in browser benchmark build. Counts UTF-8 payload bytes,
// using the JSON representation for structured values and four bytes for a wasm handle.
type Sample = { method: string; input: number; output: number; elapsed: number; serde: number };
declare global {
  var boundarySamples: Sample[];
  var boundaryWorkerSamples: Sample[];
  var boundarySerde: (milliseconds: number) => void;
}
let serde = 0;
let workerChannel: BroadcastChannel | undefined;
function size(value: unknown) {
  if (value === undefined) return 0;
  if (value instanceof Uint8Array) return value.byteLength;
  if (typeof value === 'object' && value !== null && '__wbg_ptr' in value) return 4;
  const string = typeof value === 'string' ? value : JSON.stringify(value);
  return new TextEncoder().encode(string).length;
}
export function measure<T extends unknown[], R>(
  method: string,
  fn: (...args: T) => R,
  handle = false,
) {
  return function (this: unknown, ...args: T) {
    const input = args.reduce<number>((sum, arg) => sum + size(arg), 0);
    const start = performance.now();
    serde = 0;
    let result: R | undefined;
    try {
      result = fn.apply(this, args);
      return result;
    } finally {
      const elapsed = performance.now() - start;
      const sample = {
        method,
        input,
        output: handle ? 4 : size(result),
        elapsed,
        serde,
      };
      globalThis.boundarySamples.push(sample);
      // BroadcastChannel sends to same-origin benchmark contexts.
      // oxlint-disable-next-line unicorn/require-post-message-target-origin
      workerChannel?.postMessage(sample);
    }
  };
}
let started = false;
export function instrument(type: Function) {
  if (!started) {
    started = true;
    globalThis.boundarySamples = [];
    globalThis.boundaryWorkerSamples = [];
    const channel = new BroadcastChannel('usual-office-wasm-profile');
    if (typeof document === 'undefined') workerChannel = channel;
    else
      channel.addEventListener('message', ({ data }: MessageEvent<Sample>) => {
        globalThis.boundaryWorkerSamples.push(data);
      });
    globalThis.boundarySerde = (ms) => {
      serde += ms;
    };
  }
  for (const target of [type, type.prototype]) {
    for (const key of Object.getOwnPropertyNames(target)) {
      if (key !== 'constructor' && !key.startsWith('_') && typeof target[key] === 'function') {
        target[key] = measure(key, target[key], target === type);
      }
    }
  }
}
