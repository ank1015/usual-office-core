# packages/core

Load wasm with `loadCore` in the browser or `loadCoreNode` in Node. Expose model types generated from Rust. Translate coded engine errors to CoreError. Import spreadsheet types and helpers from `@usual-office/core/sheets`. Dispose document and workbook handles when their owner closes. Build wasm before running `pnpm exec tsc -p .` or Vitest.
