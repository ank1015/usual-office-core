# Usual Office Core

Write and edit Word documents locally in your browser. The open core contains the Rust document engine and the React editor. Create a document or import a `.docx` from home. Files are saved in this browser's IndexedDB. Download a Word copy to take a document elsewhere. The production app caches its assets for offline use after the first visit.

## Google Fonts and privacy

The font picker includes an offline catalogue of Google Fonts. When you apply a Google font or
open a document that uses one, the app downloads the family if it is unavailable in the browser.
Google receives the family and style request and the connection's IP address. The request
contains no document text or title. Downloaded fonts are saved in this browser for offline use.
To turn off new downloads, clear **Download Google Fonts when used** under **File › Options**.

## Run locally

Use the Node version in `.nvmrc`, pnpm from `package.json`, Rust from `rust-toolchain.toml`, and the wasm-bindgen CLI version in `Cargo.lock`. On a new machine, `scripts/setup.sh` installs the tools and the browsers the tests use (Chromium, Firefox and WebKit).

```sh
pnpm install
pnpm dev
```

Open http://localhost:5173. The dev command builds the engine for the browser. To serve the production app locally, run `pnpm build` and `pnpm preview`.

## Checks

`pnpm check` runs formatting, lint, boundary checks, Rust and TypeScript tests, builds wasm, and checks types. `pnpm check:full` also builds the production app and exercises it in Chromium, and the embed in Firefox and WebKit too. Set `PREVIEW_PORT` to choose the browser test port.

Read [the architecture](docs/architecture.md) for the file format and editing path, [the specifications](spec/README.md) for behavior, and [AGENTS.md](AGENTS.md) for contributor instructions.

Licensed under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). Test fixtures under `spec/acceptance/fixtures/` that carry their own LICENSE keep it.
