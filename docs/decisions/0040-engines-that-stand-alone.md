# Engines that stand alone

The first phase of the roadmap in `docs/vision.md`. Each content engine is a complete unit that
a workbook knows only through one contract, so that later phases can make the workbook a
generic container (phase 2) and let others build on the engines without the app.

- **Names say what things are.** The document engine's crate is `usual-docs` (`crates/docs`),
  and the spreadsheet engine is `Sheets`, in Rust, in the wasm module and in TypeScript.
  `Workbook` means only the container of tabs. Names on the wire stay as they were: a part's
  kind is still `document` or `sheets`, and Excel's own names (`PrintScope::Workbook`,
  `protectWorkbook`) keep theirs.
- **One trait is the contract.** `usual_base::TabEngine` gives an engine's part kind, whether
  each tab is an engine of its own or one engine backs every tab of the kind (`TabSpan`; the
  sheets, decision 0034), how it is created, opened from a checkpoint with a workbook's asset
  store, how it shares asset bytes with that store, and the value a data link to it gives.
  `usual_base::JsonSnapshot` is its native JSON file. `Engine` (applying operations) and
  `ChunkedCheckpoint` stay as they were, and `TabEngine` requires both.
- **Links are read through the trait.** `link_value(part, at)` takes the reference's part and
  address as decision 0032 shapes them. Documents and canvases resolve anchors, the sheets
  anchors and A1 addresses in the sheet the part names. A deck shows links but is no source of
  them, and answers `wrongKind`.
- **Access belongs to the context, not the runtime.** What the person applying a change has
  unlocked travels in `ApplyCtx::access` as a value only the engine that defines its type
  reads (`usual_sheets::Access` for the sheets). The book runtime passes access by part kind and
  names no engine's permission type.
- **Operations are published contracts.** Each engine's operation type is a JSON Schema in
  `contracts/ops/`, generated from the Rust types and kept from drifting by a test.
- **Conformance is tested once, for every engine.** `usual-base`'s `testing` feature has
  checks every engine must pass: an exact reverse, snapshot and checkpoint round-trips, and the
  same content from the same changes on two copies. Each engine runs them on its own, built
  without the other engines.

Considered and rejected:

- Renaming the part kind `document` to `docs` to match the crate. It changes every stored
  change for a name, and phase 2 replaces the closed set of kinds anyway.
- A trait object in the context for access (`dyn Access`). Each engine's access means different
  things; a typed value it downcasts keeps the meaning in the engine.
- JSON snapshots in `TabEngine` itself. Headless builds leave them out (`json-snapshots`), so they
  are a trait of their own.
