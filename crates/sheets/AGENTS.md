# Spreadsheet engine

All grids in a workbook share one formula engine. Keep this crate pure Rust. Operations carry
caller-supplied IDs, and clocked edits take the caller's clock. The browser owns storage and undo
history. See decision 0034 and the requirements in `spec/sheets/`.

- Apply edits through `Workbook`. A batch returns an `Applied` with its reverse in undo order.
  Update the samples in `tests/reverse.rs` for every new operation. The tests check that each
  operation and its reverse restore the workbook exactly.
- Validate native files as strictly as edits. The file tag is `usual-office/workbook`, version 1.
  Examples in `tests/fixtures/` exercise the same format with different sheet features.
- Derive shared TypeScript types from Rust using the `Sheet` prefix. The wrapper re-exports them
  under their model names at `@usual-office/core/sheets`. Apply the same prefix in explicit
  tsify type overrides and wasm signature annotations.
- Run `cargo test -p usual-sheets`. When the operations change, regenerate the checked schema
  with `UPDATE_SCHEMA=1 cargo test -p usual-sheets --test schema`, then run `pnpm fix`.
