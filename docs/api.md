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

| Export                                                                                            | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openWorkbook({ backend, id, author, move?, engines?, presence?, links?, lazy?, keep?, batch? })` | Opens a workbook on any backend: a `Session` with `workbook`, `open(tab)`, `edit(change)`, `record`, `undo`/`redo`, `flush`, `fold`, `versions`, `recover`, `status`, `setAuthorName(name)`, `on('change' \| 'followed' \| 'status' \| 'presence' \| 'author' \| 'dropped' \| 'reversed' \| 'moveFailed')`. `lazy` opens a tab's engine when something asks for it (the editor's way); `keep` keeps changes not yet accepted (`memoryKeep()`, `pageKeep()`). Close it, or `await using` it. The editor takes one ([decision 0046](decisions/0046-the-editor-edits-a-session.md)). |
| `withLocalCache(remote, local)`                                                                   | A `RemoteBackend` with a copy of each log kept on the device.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PresenceChannel`, `Presence`, `LinkResolver`, `MoveOwn`, `SessionStatus`, `SessionChange`        | The hooks a host implements, and the session's types. Presence is a [contract](../contracts/presence.schema.json).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@usual-office/session/indexeddb`: `indexedDbBackend({ name })`, `pageKeep()`                     | The device's backend, in IndexedDB, with every optional capability (tabs and `openedAt` in `list`, `opened`, `watch`, `size`, versions, binary checkpoints); and the page's kept changes, in localStorage. Each backend has its own database, connection and channels between pages, so backends of other names (or `indexedDB` factories) keep apart on one page. `upgradeBlocked` and `onUpgradeBlocked(listener)` tell when its database waits for the device's other pages to upgrade; `close()` lets go of its connection and channels.                                      |
| `@usual-office/session/memory`: `memoryBackend()`                                                 | A `RemoteBackend` held in memory: for tests, servers and examples.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## `@usual-office/editor`: the editors, in React

React 19. A host builds it with Vite: the editor imports stylesheets, workers, wasm and word lists
as Vite does, and a canvas tab's frames need the `canvasRuntime()` plugin
(`examples/react-app/vite.config.ts`). The plugin emits the scripts the frames run as files of
the build, which each frame loads by URL, so a page whose Content Security Policy allows only
its own scripts runs them (`contracts/embed.md`).

| Entry point                                    | What it gives                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@usual-office/editor`                         | `WorkbookEditor` (`session`, `tab`, `mode`, `chrome`, `services`, `extensions`, `ref`), its handle (`WorkbookEditorHandle`: `focus`, `commands`, `address`, `selection`, `on`, `export`); `importFile(backend, file?)`; `defineExtension` and the extension types (an extension edits through `ctx.session`); `builtIns`; `googleFonts`; the person's preferences a host gives as `services.preferences` (`Preferences`, `localPreferences()` in `localStorage`, `memoryPreferences()`, the default); `revokeImageUrls`; `parseRoute`/`hrefOf`; the skeletons. |
| `@usual-office/editor/docs`                    | `DocumentEditor`, one document tab, and `DocumentView` (`session`, `tab`), the read-only one Print and PDF draw.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@usual-office/editor/sheets`                  | `SheetEditor` and `SheetView`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@usual-office/editor/slides`                  | `SlidesEditor` and `SlidesView`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@usual-office/editor/canvas`                  | `CanvasEditor` and `CanvasView`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@usual-office/editor/workspace`               | `Workspace` (`backend`, `author`, `open`, `href`), the list of a backend's workbooks the reference app shows, and `FileList`.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@usual-office/editor/vite`                    | `canvasRuntime()`, the Vite plugin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `@usual-office/editor/style.css`, `/fonts.css` | The editor's styles and its bundled fonts. Restyle it through the `--uo-*` variables ([contract](../contracts/extensions.md#css-variables)).                                                                                                                                                                                                                                                                                                                                                                                                                   |

Extensions, chrome, modes and the CSS variables are a [contract](../contracts/extensions.md).

## `@usual-office/embed`: one script tag

`dist/embed.js` defines `UsualOffice` (`mount`, `frame`, `defineElement`) and the
`<usual-office-workbook>` element. Served as it is from `dist/`, it needs no build step. A
bundler imports `mount`, `frame` and `defineElement` from `@usual-office/embed`, with the types
of the options (`EmbedOptions`) and the handle (`EmbedEditor`). Its options, handle, element and
frame messages are a [contract](../contracts/embed.md). `frame` takes `storage: { remote }` as
`mount` does: the page keeps its `RemoteBackend` and the frame calls it over a `MessagePort`.
Self-hosted with `assetsUrl`, it runs under a strict Content Security Policy; a canvas tab also
needs `style-src 'unsafe-inline'` (the contract says why).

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
