# Usual Office Core

Write and edit Word documents locally in your browser. The open core contains the Rust document engine and the React editor. Create a document or import a `.docx` from home. Files are saved in this browser's IndexedDB. Download a Word copy to take a document elsewhere. The production app caches its assets for offline use after the first visit.

## Run locally

Use the Node version in `.nvmrc`, pnpm from `package.json`, Rust from `rust-toolchain.toml`, and the wasm-bindgen CLI version in `Cargo.lock`. On a new machine, `scripts/setup.sh` installs the tools and Chromium.

```sh
pnpm install
pnpm dev
```

Open http://localhost:5173. The dev command builds the engine for the browser. To serve the production app locally, run `pnpm build` and `pnpm preview`.

## Checks

`pnpm check` runs formatting, lint, boundary checks, Rust and TypeScript tests, builds wasm, and checks types. `pnpm check:full` also builds the production app and exercises it in Chromium. Set `PREVIEW_PORT` to choose the browser test port.

Read [the architecture](docs/architecture.md) for the file format and editing path, [the specifications](spec/README.md) for behavior, and [AGENTS.md](AGENTS.md) for contributor instructions.

License status: UNLICENSED. The owner will choose a license.
