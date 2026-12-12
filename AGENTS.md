# Working on Usual Office Core

This repository contains the engines of Usual Office (documents, spreadsheets, presentations, canvases of HTML), the packages that put them in other programs, and the reference app. Read the instructions in the folder you change, the applicable requirement in `spec/` (`docs`, `sheets`, `slides`, `canvas`, `html`, `links`, `changes`), and the relevant decision in `docs/decisions/`.

## Layout

| Folder               | Responsibility                                                              |
| -------------------- | --------------------------------------------------------------------------- |
| `crates/docs`        | Pure Rust document model, operations, native files and Word interchange     |
| `crates/sheets`      | Pure Rust spreadsheet model, formulas, operations and native workbook files |
| `crates/slides`      | Pure Rust slides model: decks, masters, layouts, PowerPoint files           |
| `crates/canvas`      | Pure Rust canvas model: pages, frames of HTML, element trees, components    |
| `crates/book`        | The workbook's structure, the change every tab's edits travel in            |
| `crates/base`        | What every engine shares: codecs, errors, validation, protocol types        |
| `crates/ooxml`       | ZIP containers and XML parts of Office files                                |
| `crates/drawingml`   | DrawingML, the drawing language Office files share                          |
| `crates/wasm`        | wasm-bindgen interface to the engines, one module each                      |
| `crates/wasm-io`     | Office import and export, a module loaded on use                            |
| `crates/bundle`      | The headless workbook runtime, and `bundle!` for a wasm module of engines   |
| `crates/wasm-server` | The headless runtime with the built-in engines, for servers and workers     |
| `packages/core`      | Typed JavaScript handles, `load()`, files, and the backend protocol         |
| `packages/session`   | An open workbook over any backend; the IndexedDB and memory backends        |
| `packages/editor`    | The editors and the file list, as React components a host embeds            |
| `packages/embed`     | The editor on any page: one script, a web component, an iframe              |
| `contracts`          | The public contracts: operations, files, the backend, presence, the embed   |
| `examples`           | Programs that use the packages as another project would                     |
| `apps/web`           | The app: routing, the file list, a workbook's editor, offline support       |
| `spec`               | Requirements, Word references and acceptance tests                          |
| `scripts`            | Setup, builds and checks                                                    |

## Making a change

1. Reproduce a bug with a failing test. Read the nearest implementation and its tests before editing.
2. Make every edit a change through the session (`session.edit` or `session.record`), so it is applied all or none, committed in order and undone exactly. Supply time and identifiers in the change, never from the machine where it is applied.
3. Define shared types in Rust. Keep the file format and browser storage versioned. A format change needs a requirement and a tested upgrade from every shipped version.
4. Use accessible roles and names in browser tests. Wait for conditions. Keep the checks, tests and dependency boundaries intact.
5. Run `pnpm check` while working and `pnpm check:full` before opening a pull request. Use one branch per change and fill in the PR template, including decisions made.
6. Specifications describe behavior before implementation. Implementation changes leave specifications, checks and decisions to the spec author. Ask about unspecified behavior.

The Rust engines own the content. The session owns what is saved and in which order, and each copy's undo. The host owns the page: its address, storage, the person's name and preferences, and fonts. See [the architecture](docs/architecture.md).
