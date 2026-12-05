# 0001: A Rust engine in wasm, a React app, one repository

**Decided.** The engine (documents, operations, files, and later formulas, import and export) is
Rust in `crates/core`, compiled to WebAssembly through `crates/wasm`. The app is React, in
`apps/web`. TypeScript reaches the engine through `packages/core`. All of it is one repository:
a Cargo workspace and a pnpm workspace side by side.

**Why.**

- The whole suite has to run in a browser with no server. Rust in wasm is fast enough for large
  sheets and for file formats, and the same engine can run on a server later (for agents, for
  sync) unchanged.
- One repository: a change that crosses the engine and the app is one pull request, checked
  once.
- TypeScript packages are used from their source, not built: only the wasm is built. Nothing
  can be stale between packages but the wasm, which every command builds first.

**Not chosen.** An engine in TypeScript (simpler, slower, and no second home on a server for
free); a repository per part (every crossing change becomes several).

**What it means.** Logic goes in `crates/core`. `crates/wasm` and `packages/core` only translate.
