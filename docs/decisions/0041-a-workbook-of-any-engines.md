# A workbook of any engines

The second phase of the roadmap in `docs/vision.md`. Decision 0040 made each engine a unit that
stands alone behind one contract (`usual_base::TabEngine`). This phase makes the workbook a
container that knows no engine by name, so a host can hold the built-in engines, some of them,
or an engine of its own, and so the SDK has the shape others build on.

- **The book crate knows no engine.** `usual-book` depends on `usual-base` alone. An
  `EngineRegistry` lists the kinds of engine a workbook can hold, each an `EngineKind` made from
  any `TabEngine`: `EngineKind::of::<E>()`, or `EngineKind::with_json::<E>()` for one that also
  reads and writes its native file. `WorkbookRuntime::new(book, registry)` mounts engines by kind
  (`mount_new`, `mount_json`, `mount_packed`, `mount_checkpoint`, or `mount` with one made
  elsewhere) and keeps them behind one object-safe face, `Mounted`; typed access is
  `engine::<E>(tab)`. Engines are compiled in: a change stays one atomic pass in Rust, so an
  engine written in JavaScript is not supported there.
- **A part is open.** A change's part is `{ kind, tab?, ops, ifRevision? }`, dispatched by
  `kind`: `book`, or a registered engine's `TabEngine::KIND`. `tab` names the tab for an engine
  that backs one tab and is absent for one that backs every tab of its kind (`TabSpan::Shared`,
  the sheets). The envelope check knows no kinds; a runtime refuses a part of a kind it holds no
  engine for, or one whose `tab` does not fit the engine. `ifRevision` is passed to any engine,
  unless the change was accepted elsewhere.
- **A book tab's kind is open, and a shared engine's tab names its part.** `Tab.kind` is a
  string; `TabEngine::TAB_KINDS` says which tab kinds an engine backs (`sheet` for the sheets,
  `canvas` and `html` for the canvas engine). A sheet tab's `sheet` field is now `part`, for any
  shared engine. Only a tab that names a part is hidden, as a sheet is. There are no users, so
  no file or stored workbook is migrated (decision 0040's rule for renames on the wire does not
  hold here: this one is the point of the phase).
- **The book and a shared engine are checked together, for any shared engine.**
  `Book::check_parts(tab_kinds, parts)` is CHANGE-BOOK-004 for any engine that backs every tab
  of its kinds: `TabEngine::shared_parts` gives its parts in order (the grid sheets). After a
  change, the runtime checks every mounted shared engine when the book changed, else the ones
  the change touched.
- **An engine's latest change is put back generically.** `TabEngine::last_change` and
  `set_last_change` replace the runtime's special case for the sheets (whose random numbers
  start from the change's ID, CHANGE-SAME-002): a refused change puts every touched engine's back.
- **Links are routed by the workbook.** `WorkbookRuntime::link_value(tab, at)` finds the tab's
  kind, the engine that backs it, and, for a shared engine, the part the tab shows, then asks
  `TabEngine::link_value`.
- **A wasm module is composed.** `usual-bundle` holds the runtime's calls as a JavaScript host
  makes them and `bundle![EngineKind…]`, which makes the invoking crate a wasm module with a
  `WorkbookRuntime` class for exactly those engines. `usual-wasm-server` (was
  `usual-wasm-worker`) is the built-in bundle, and `@usual-office/core/server` (was `/worker`)
  wraps any bundle's module with one TypeScript `WorkbookRuntime`. The vision named the macro
  `usual_wasm::bundle!`; it lives in its own crate because a crate whose wasm-bindgen exports are
  linked into another module adds its exports there too.
- **The browser applies parts by kind too.** TypeScript `applyChange` asks a holder for the
  engine of a part's kind (`engine(kind, tab)`, any `PartEngine`: `applyPart`, optional
  `lastChange`, optional `shared`), with the built-in shortcuts (`document()`, `sheets()`…)
  adapted to the same interface. `@usual-office/core/book` adds `Workbook`, a container of any
  engines with link routing, and `ChangeBuilder`, which builds a change part by part, timed in
  the workbook's timezone.
- **Every handle has one shape.** `Document`, `Sheets`, `Canvas` and `Deck` are
  `EngineHandle`s: `kind`, `assetStore`, `applyPart(ops, context)` with its reverse, `toJson`,
  `checkpoint`, `linkValue` and `free`. They are the `PartEngine`s a change is applied to, with
  no adapter; `Sheets` adds `shared`, its sheets as the parts its tabs show. A change's context
  is one type, `PartContext`, for the handles and `applyChange`.
- **Assets belong to a workbook, not the page.** A handle is opened with an `AssetStore` and
  keeps the bytes its content names there; tabs opened with the same store share them. The app
  keeps one per open workbook. `Canvas.toJson()` and `Deck.toJson()` leave the bytes out, in the
  store; `toJsonWithAssets()` keeps them in.
- **One loader.** `load({ engines, assetsUrl, wasm })` loads the named wasm modules once each:
  fetched in a browser, read from their files in Node, or instantiated from given bytes. It
  replaces every per-engine loader, and `server` is one of its engines.
- **The workbook file is the core's.** `.uoffice` is read and written by `core/io`, pure:
  native files, grids and asset bytes in and out. A sheet tab names its sheet as `part`.
- **The contracts cover the workbook.** `contracts/` adds each engine's native file schema
  (generated from Rust and kept by each crate's schema test), the change envelope, the book and
  its operations, the `.uoffice` file, and `checkpoint.md`, the byte layout of `UOCK`
  checkpoints.
- **Conformance travels.** Each engine's conformance fixture is kept as JSON in
  `packages/core/fixtures/conformance`, and `@usual-office/core/testing` runs the same batches
  through TypeScript handles (`checkEngine`).
- **Examples are checked.** `examples/custom-engine` builds a toy engine the core does not know
  into its own bundle, runs the conformance suite on it, and drives it natively and from Node.
  `pnpm check` builds and runs the examples.
