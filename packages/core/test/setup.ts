// The tests run in Node, where `load` reads each engine from its file, as any Node program does.
import { readFileSync } from 'node:fs';

import { load } from '../src/index.ts';
import { loadWorkerSync } from '../src/worker.ts';

await load();
// The headless runtime, until it is loaded as `load({ engines: ['server'] })` (phase 2).
loadWorkerSync(readFileSync(new URL('../wasm-worker/usual_wasm_worker_bg.wasm', import.meta.url)));
