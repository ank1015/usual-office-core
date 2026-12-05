// The engine in the Worker, for the agents' tools: the same wasm build as the browser's
// (packages/core), imported as a compiled module (wrangler bundles a `.wasm` import as one) and
// loaded once per isolate, the first time an agent's request needs it.

import { loadCoreSync } from '@usual-office/core';

import wasm from '../../../../packages/core/wasm/usual_wasm_bg.wasm';

let loaded = false;

export function loadEngine(): void {
  if (loaded) return;
  loadCoreSync(wasm);
  loaded = true;
}
