// The engine in Node (and so on a server, or in a Worker that can read files): the same wasm
// as the browser's, read from its file beside this package. Import this module there instead
// of loading the engine by `fetch`.

import { readFileSync } from 'node:fs';

import { loadCoreSync } from './index.ts';

export * from './index.ts';

/** Loads the engine in Node, at once, from the `.wasm` file beside this package. */
export function loadCoreNode(): void {
  loadCoreSync(readFileSync(new URL('../wasm/usual_wasm_bg.wasm', import.meta.url)));
}
