# Architecture

This page follows an edit from the browser, through the Rust engines, to storage and to the
other copies of the workbook. [The vision](vision.md) says why the parts are cut this way.
[The decisions](decisions/README.md) record each choice, and [the specifications](../spec/README.md)
the behaviour.

## The layers

Each layer uses only the layers below it. `boundaries.json` lists what each crate and package
may depend on, and `pnpm check` enforces it.

| Layer   | Where                                       | What it owns                                                                                                                                                   |
| ------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Engines | `crates/docs`, `sheets`, `canvas`, `slides` | Each kind's model, its operations and its native file, in pure Rust. Office files are read and written by `ooxml` and `drawingml`.                             |
| Book    | `crates/book`, `crates/base`                | The workbook's structure (tabs, groups, name, timezone), the change that carries every tab's edits, and what all the engines share.                            |
| wasm    | `crates/wasm`, `wasm-io`, `wasm-server`     | The engines behind wasm-bindgen: one module per engine, Office I/O in its own module loaded on use, and a headless runtime for servers (`bundle`).             |
| Core    | `packages/core`                             | Typed handles over the modules (`Document`, `Sheets`, `Canvas`, `Deck`, `Book`), `load()`, asset stores, checkpoints, and the backend protocol.                |
| Session | `packages/session`                          | An open workbook over any backend: it applies and commits changes, follows others' changes, and keeps undo, presence and links. IndexedDB and memory backends. |
| Editor  | `packages/editor`                           | The React editors. They edit the `Session` their host gives them, and everything else of the page comes through props.                                         |
| Hosts   | `packages/embed`, `apps/web`, `examples`    | The embed (one script, an element or an iframe), the reference app (routing, the file list, offline support), and programs that use the packages.              |

The engines decide what a workbook contains. The session decides what has been saved, and in
which order. The host decides everything about the page: its address, its storage, the
person's name and preferences, and fonts.

## An edit, end to end

1. **The editor makes operations.** Typing, a ribbon command, a comment or a drag gives each
   kind's operations (`contracts/ops/`). The editor puts them in a change (`ChangeBuilder`):
   an ID, the author, the time, and one part for each tab it touches
   (`contracts/change.schema.json`). It calls `session.edit(change)`, or `session.record` for
   a change an engine has already applied, as a canvas's session does.
2. **The engines apply it, all or none.** The session's `Workbook` applies each part to the
   engine mounted at its tab (`applyChange`). Rust validates and applies a part atomically and
   returns its reverse. If any part is refused, the parts already applied are reversed, and
   the change was never made (CHANGE-ENV-002). Time, random numbers and new IDs come from the
   change, not the machine, so every copy that applies it gets the same result (CHANGE-SAME).
3. **The editor shows it.** Each kind reads what changed from its handle (next section). The
   session tells listeners through `on('change')`.
4. **The session keeps the reverse.** Undo and redo commit new changes made of the reverse
   (CHANGE-LOG-005). Each copy undoes only its own changes.
5. **The change is committed in order.** The session's `WorkbookCopy` commits its changes one
   at a time, each with the revision it was made at (CHANGE-LOG-002). The backend accepts the
   change and gives it the next revision, or answers with the changes the copy has not seen.
   The copy then takes back its own changes that are not yet accepted, applies the others',
   and applies its own again. A host may pass a `move` function to move them past the others'
   first (CHANGE-LOG-003). Until accepted, own changes are kept with the host's `keep`
   (`pageKeep()` in a browser), so a page closed mid-commit loses nothing.
6. **Other copies follow.** Every other open copy applies each accepted change once, in order,
   to the engines it has open (CHANGE-LOG-004). On one device, pages hear of changes through
   the backend's channels. A remote backend's `follow` brings them from elsewhere.
7. **The content is folded.** A backend keeps each engine's content at a revision, plus the
   changes after it. After an accepted change paints, and at once when the page is hidden or
   the tab closes, the session folds the changes into the content (CHANGE-LOG-006). The content
   goes as a binary checkpoint (`contracts/checkpoint.md`) to a backend that keeps them, as the
   IndexedDB one does, and as JSON to the others.

## The boundary between the engines and the editors

A call into wasm costs a copy across the boundary, so the handles hand back what changed
rather than the whole of it:

- **Documents.** Once the editor asks for `editorView()`, each `apply` returns the reverse with
  a record of what changed, compared with the previous view. Body blocks, margin paragraphs,
  notes and comment threads have stable IDs. A record carries the new values at their final
  indices, and one splice when order changes. Rust resolves list labels, references, TOC
  entries and review marks first, so a record can reach past an operation's target. A batch
  that only inserts or deletes text replaces the edited paragraphs' runs without comparing the
  whole document. The TypeScript wrapper patches the view at once and keeps the unchanged
  objects, which is what React redraws by. Debug builds check every patched view against a
  fresh one.
- **Sheets.** One `Sheets` handle keeps every grid of the workbook, with the dependency graph
  for formulas across sheets. The editor reads ranges, layout, formats, merges and objects as
  it draws. `apply` answers with the regions that changed.
- **Canvases and HTML.** Each frame is an iframe whose `srcdoc` is the frame's HTML. A runtime
  inside it, a script file the build emits (`canvasRuntime()`), reports selection, layout and
  text edits back over `postMessage`. A canvas session batches them into operations.
- **Slides.** The deck lays out a slide in Rust. The editor paints it on a canvas element and
  measures text through the engine's cache.

## Storage

A workbook is kept as its changes, in order (decision 0038, spec/changes "The log"). A backend
implements the protocol in `contracts/backend.md`. `testBackend` from `@usual-office/core/testing`
checks one against it, optional capabilities included.

- **On the device**, `indexedDbBackend({ name })` keeps one IndexedDB database of that name,
  version 3 (`packages/session/src/indexeddb/db.ts`):
  - `workbooks`: each workbook's book, the revisions of its log and its content, and its dates;
  - `checkpoints` and `chunks`: each engine's content, as JSON or as a binary checkpoint's
    manifest and chunks;
  - `logs`: the accepted changes;
  - `versions`: saved versions of a tab;
  - `assets`: asset bytes, by workbook.

  It is a caching backend: `withLocalCache(remote, local)` puts it in front of a remote one,
  and gives the device's copy while offline. Pages on the device hear of each other's changes
  through `BroadcastChannel`s named after the database.

- **In memory**, `memoryBackend()` holds the same log for tests, servers and the embed's
  `memory` storage.
- **Pictures and other bytes** are kept apart from content, once per workbook, by the SHA-256
  of their bytes (CHANGE-ASSET-001). A session's `AssetStore` holds the bytes the open engines
  name. A change that adds a picture carries the bytes beside it.
- **A whole workbook as one file** is `.uoffice` (`contracts/uoffice.schema.json`): the book,
  each engine's native file (`contracts/files/`) and every asset once. `@usual-office/core/io`
  reads and writes it.

## Office files

Word, Excel and PowerPoint import and export run in the `io` wasm module, loaded the first time
a file is read or written. Import reads the zipped Office Open XML parts into each engine's
model, and reports what it does not model. Export writes from the engine's content and the
asset store. In the editor, Word export runs in a worker that loads only the `io` module.
`fromXlsx`, `toXlsx` and their docx and pptx kin convert whole workbooks headless. PDF export
uses the browser's print dialog and each kind's print view.

## The page around the editor

The editor reads nothing of the page. The host passes:

- the session to edit;
- the person's preferences (`services.preferences`);
- fonts (`services.fonts`);
- how to open links and print;
- `navigate`, which the host maps onto its own address.

`apps/web` keeps the address in the hash, in the editor's link format (`#/book/<id>/<tab>`). It
gives `localPreferences()` and `googleFonts()`, and opens a session per workbook shown with
`pageKeep()`. Its production build precaches the shell, the editors, the fonts and the engines
in a service worker, so it opens offline after the first visit.

`googleFonts()` is the app's only request to a third party. It asks `fonts.googleapis.com` for
CSS and `fonts.gstatic.com` for WOFF2 files, without credentials, a referrer or document
content. It caches both in Cache Storage and registers the faces with the browser. Word export
carries family names, and Word substitutes a family it lacks. Calibri falls back to the
bundled Carlito.
