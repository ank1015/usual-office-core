// The engine in Node (and so on a server, or in a Worker that can read files): the same wasm
// as the browser's, read from its files beside this package. Import this module there instead
// of loading the engine by `fetch`.

import { readFileSync } from 'node:fs';

import { loadCoreSync } from './index.ts';
import { loadIoSync } from './io.ts';
import { loadWorkerSync } from './worker.ts';

export * from './index.ts';

/** Loads both the main editor WASM and the Office I/O WASM synchronously in Node. */
export function loadCoreNode(): void {
  loadCoreSync(readFileSync(new URL('../wasm/usual_wasm_bg.wasm', import.meta.url)));
  loadIoSync(readFileSync(new URL('../wasm-io/usual_wasm_io_bg.wasm', import.meta.url)));
}

/** Loads the headless Cloudflare DO / server worker WASM synchronously in Node. */
export function loadWorkerNode(): void {
  loadWorkerSync(
    readFileSync(new URL('../wasm-worker/usual_wasm_worker_bg.wasm', import.meta.url)),
  );
}
