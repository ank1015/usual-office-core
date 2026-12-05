// QuickJS (QuickJS-ng, compiled to wasm by quickjs-emscripten), which runs agents' scripts in the
// Worker (decision 0027). A Worker cannot compile wasm from bytes at run time: its `.wasm` is
// imported as a compiled module, as the engine's is (src/mcp/engine.ts), and given to the
// variant. Each run gets a new instance of it, so that the memory one script grew is let go with
// it (a wasm memory never shrinks), and nothing one script did is left for the next.

import variant from '@jitl/quickjs-ng-wasmfile-release-sync';
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';

// By its path: wrangler compiles an import whose name ends in `.wasm`, and the package's export
// for it (`/wasm`) does not.
import wasmModule from '../../node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm';

const instance = newVariant(variant, { wasmModule });

/** A new QuickJS, with a wasm memory of its own. */
export function newQuickJS(): Promise<QuickJSWASMModule> {
  return newQuickJSWASMModuleFromVariant(instance);
}
