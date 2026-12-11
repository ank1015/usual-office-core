# API reference

What each package exports, by entry point, and which part of it is the public API. The packages
share one version (`0.1.0`); the contracts in [`contracts/`](../contracts/README.md) are
versioned with them. Every export has a doc comment in the source, which is the detailed
reference; this page is the map. The [vision](vision.md) explains the layers, and
[`examples/`](../examples/README.md) has a working program for each way in.

An export not named here is one the packages use among themselves. It may change in any
version.

## `@usual-office/core`: engines and files, headless

Runs in browsers, Node, Deno, Bun and Workers. The engines are wasm, loaded on demand.

| Entry point                  | What it gives                                                                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@usual-office/core`         | `load({ engines })` and `isLoaded`, which fetch and start the engines (`ENGINES`: `book`, `docs`, `sheets`, `canvas`, `slides`, `io`); `Document`, the document engine; `AssetStore`; `CoreError`; the document's types (`Op`, `Doc`, `Paragraph`…). |
| `@usual-office/core/sheets`  | `Sheets`, the grids engine every sheet tab shares, with its types (`Op`, `CellRead`…), formula and number-format helpers (`translateFormula`, `formatNumber`…) and catalogs.                                                                         |
| `@usual-office/core/canvas`  | `Canvas`, the canvas and HTML engine, with its types.                                                                                                                                                                                                |
| `@usual-office/core/slides`  | `Deck`, the slides engine, with its types.                                                                                                                                                                                                           |
| `@usual-office/core/book`    | `Book`, a workbook's structure (`BookValue`, `BookOp`), the change envelope (`Change`, `Part`) and `applyChange`, which applies a change to a `ChangeHolder` of engines.                                                                             |
| `@usual-office/core/io`      | Office files: `docToDocx`, `snapshotFromDocx`, `readXlsx`, `workbookToXlsx`, `fromPptxRaw`, `slidesToPptx`, the `.uoffice` file (`makeWorkbookFile`, `readWorkbookFile`, `writeWorkbookFile`).                                                       |
| `@usual-office/core/backend` | The backend protocol's types: `Backend`, `WorkbookLog`, `RemoteBackend`, `Upstream`, `CachingBackend`, `CommitResult`… ([contract](../contracts/backend.md)).                                                                                        |
| `@usual-office/core/server`  | `WorkbookRuntime`, a workbook applied on a server without a page (folding, link values), over `builtInBundle` or a bundle of a host's own engines (`examples/custom-engine`).                                                                        |
| `@usual-office/core/testing` | `testBackend`, which checks a backend against the protocol, and `checkEngine` with the conformance `fixtures`, which check an engine.                                                                                                                |
| `@usual-office/core/node`    | `Sheets` for Node, loading its wasm from the file beside it.                                                                                                                                                                                         |

Every engine's operations, native file and checkpoint are contracts: `contracts/ops/`,
`contracts/files/` and `contracts/checkpoint.md`.

## `@usual-office/session`: an open workbook

| Export                                                                                     | What it is                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openWorkbook({ backend, id, author, move?, engines?, presence?, links? })`                | Opens a workbook on any backend: a `Session` with `workbook`, `edit(change)`, `undo`/`redo`, `flush`, `status`, `on('change' \| 'status' \| 'presence' \| 'moveFailed')`. Close it, or `await using` it. |
| `configure({ backend, authorName, authorId?, move?, ready?, assetsReleased? })`            | Sets up the page for the editor, once, before a workbook opens: where its workbooks are kept (a `CachingBackend`), who makes changes, and the host's `move`.                                             |
| `withLocalCache(remote, local)`                                                            | A `RemoteBackend` with a copy of each log kept on the device.                                                                                                                                            |
| `PresenceChannel`, `Presence`, `LinkResolver`, `MoveOwn`, `SessionStatus`, `SessionChange` | The hooks a host implements, and the session's types. Presence is a [contract](../contracts/presence.schema.json).                                                                                       |
| `@usual-office/session/indexeddb`: `indexedDbBackend({ name })`                            | The device's backend, in IndexedDB. One database per page. The entry point's other exports are the editor's.                                                                                             |
| `@usual-office/session/memory`: `memoryBackend()`                                          | A `RemoteBackend` held in memory: for tests, servers and examples.                                                                                                                                       |

## `@usual-office/editor`: the editors, in React

React 19. A host builds it with Vite: the editor imports stylesheets, workers, wasm and word lists
as Vite does, and a canvas tab's frames need the `canvasRuntime()` plugin
(`examples/react-app/vite.config.ts`).

| Entry point                                    | What it gives                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@usual-office/editor`                         | `WorkbookEditor` (`book`, `tab`, `mode`, `chrome`, `services`, `extensions`, `presence`, `ref`), its handle (`WorkbookEditorHandle`: `focus`, `commands`, `address`, `selection`, `on`, `export`); `importFile`; `defineExtension` and the extension types; `builtIns`; `googleFonts`; `currentAuthor`; `revokeImageUrls`; `parseRoute`/`hrefOf`; the skeletons. |
| `@usual-office/editor/docs`                    | `DocumentEditor`, one document tab, and `DocumentView`, the read-only one Print and PDF draw.                                                                                                                                                                                                                                                                    |
| `@usual-office/editor/sheets`                  | `SheetEditor` and `SheetView`.                                                                                                                                                                                                                                                                                                                                   |
| `@usual-office/editor/slides`                  | `SlidesEditor` and `SlidesView`.                                                                                                                                                                                                                                                                                                                                 |
| `@usual-office/editor/canvas`                  | `CanvasEditor` and `CanvasView`.                                                                                                                                                                                                                                                                                                                                 |
| `@usual-office/editor/workspace`               | `Workspace`, the list of workbooks the reference app shows, and `FileList`.                                                                                                                                                                                                                                                                                      |
| `@usual-office/editor/vite`                    | `canvasRuntime()`, the Vite plugin.                                                                                                                                                                                                                                                                                                                              |
| `@usual-office/editor/style.css`, `/fonts.css` | The editor's styles and its bundled fonts. Restyle it through the `--uo-*` variables ([contract](../contracts/extensions.md#css-variables)).                                                                                                                                                                                                                     |

Extensions, chrome, modes and the CSS variables are a [contract](../contracts/extensions.md).

## `@usual-office/embed`: one script tag

`dist/embed.js` defines `UsualOffice` (`mount`, `frame`, `defineElement`) and the
`<usual-office-workbook>` element. Served as it is from `dist/`, it needs no build step. A
bundler imports `mount`, `frame` and `defineElement` from `@usual-office/embed`, with the types
of the options (`EmbedOptions`) and the handle (`EmbedEditor`). Its options, handle, element and
frame messages are a [contract](../contracts/embed.md).

## Building and publishing

`node scripts/build-packages.ts` builds core, session and editor to `dist/` (JavaScript and
declarations, with the stylesheets and other files their modules load).
`pnpm --filter @usual-office/embed build` builds the embed's site. `node scripts/pack.ts` does
both and packs the four tarballs into `packed/`, as npm would publish them: `publishConfig`
points each package's `exports` at `dist`. `scripts/check-packed.sh` (in `pnpm check:full`)
installs the tarballs into a new project, converts files with the core in Node, and type-checks
and builds `examples/react-app` against them.

The packages are `private` until the licence question in the vision is settled. Publishing is
then `npm publish packed/<file>.tgz` for each, by a maintainer.
