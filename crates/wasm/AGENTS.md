# crates/wasm

Expose the pure engines with wasm-bindgen: the book, documents, sheets, canvases and slides, each behind its feature, so each builds into a module of its own (`scripts/build-wasm.sh`; `packages/core/wasm-<engine>/`). Office I/O is `crates/wasm-io`, a module loaded on use. Reuse Rust types for serialized input, output and TypeScript declarations. Keep model validation and editing semantics in the engines' crates. Build with `scripts/build-wasm.sh --dev` and test the TypeScript interface with Vitest.
