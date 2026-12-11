# Working on Usual Office Core

This repository contains the local document, spreadsheet and canvas engines and the browser app. Read the instructions in the folder you change, the applicable requirement in `spec/docs/`, `spec/sheets/` or `spec/canvas/`, and the relevant decision in `docs/decisions/`.

## Layout

| Folder             | Responsibility                                                              |
| ------------------ | --------------------------------------------------------------------------- |
| `crates/docs`      | Pure Rust document model, operations, native files and Word interchange     |
| `crates/sheets`    | Pure Rust spreadsheet model, formulas, operations and native workbook files |
| `crates/canvas`    | Pure Rust canvas model: pages, frames of HTML, element trees, components    |
| `crates/wasm`      | wasm-bindgen interface to the engines                                       |
| `packages/core`    | Typed JavaScript interface and browser and Node loaders                     |
| `packages/session` | An open workbook over any backend; the IndexedDB and memory backends        |
| `packages/editor`  | The editors and the file list, as React components a host embeds            |
| `packages/embed`   | The editor on any page: one script, a web component, an iframe              |
| `contracts`        | The public contracts: operations, files, the backend, presence, the embed   |
| `examples`         | Programs that use the packages as another project would                     |
| `apps/web`         | The app: routing, the file list, a workbook's editor, offline support       |
| `spec`             | Requirements, Word references and acceptance tests                          |
| `scripts`          | Setup, builds and checks                                                    |

## Making a change

1. Reproduce a bug with a failing test. Read the nearest implementation and its tests before editing.
2. Apply document edits through the editor's `apply` and the engine's operation batch. Keep undo and redo exact. Supply time and identifiers at the boundary.
3. Define shared types in Rust. Keep the file format and browser storage versioned. A format change needs a requirement and a tested upgrade from every shipped version.
4. Use accessible roles and names in browser tests. Wait for conditions. Keep the checks, tests and dependency boundaries intact.
5. Run `pnpm check` while working and `pnpm check:full` before opening a pull request. Use one branch per change and fill in the PR template, including decisions made.
6. Specifications describe behavior before implementation. Implementation changes leave specifications, checks and decisions to the spec author. Ask about unspecified behavior.

The Rust engine owns document contents. The browser owns file identities, titles, storage, keyboard state and undo history. See [the architecture](docs/architecture.md).
