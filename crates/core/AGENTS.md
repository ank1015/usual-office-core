# crates/core: the engine

Documents, the operations that change them, and their files. Pure Rust: it builds and is
tested natively (`cargo test -p usual-core`), and knows nothing of browsers.

## Rules

- **Only `Workbook::apply` changes a workbook** (and `apply_envelope`, which applies a change's
  operations at its time, and `apply_with_reverse`). Every public way to change one is an `Op`.
- **Every change is reversed exactly** (`src/reverse.rs`, `src/restore.rs`,
  `docs/decisions/0012-changes-and-reverses.md`): applying gives back the operations that undo
  it. The engine's own tests run with the `verify-reverse` feature, which checks after every
  operation they apply (on a small workbook) that its reverse gives back the file and values.
- **A refused operation changes nothing.** Check everything before changing anything, and
  return an `Error`. `tests/workbook.rs` has a test that a refused operation leaves the workbook
  as it was: add each new refusal to it.
- **No clock, no randomness, no I/O.** IDs are given in the operation by the caller.
- **Limits are Excel's** (rows, columns, cell length, sheet names), so that every workbook can be
  saved as an Excel file. Say so where a limit is defined.
- **Errors**: one variant per reason, with a `code()` that never changes once shipped (the app
  and other programs match on it) and a message for people.
- **A tab is a sheet of a kind** (`SheetKind`, decision 0020): every tab of a workbook, of any
  kind, is in `Workbook.sheets`, in the order the tab bar shows. Only a `sheet` has cells.
- **A page's HTML is its source** (decisions 0021, 0022): edits to its elements find them by
  `data-uid` with `src/page/html.rs` and change only their text; each has its exact undo in
  `src/page/edit.rs` (`inverse`), and a page written whole moved past one has it made in it.
- **Types the app sees** derive `Serialize`, `Deserialize` and, under the `tsify` feature,
  `tsify::Tsify`: that is how TypeScript gets them. Field names are camelCase on the wire.

## The file format: the users' data

`src/file.rs` reads and writes a workbook's file. Its doc comment has the rules; in short:

- A change to what is written is a **new version**: `VERSION` goes up, a reader for the new
  version is added, the old readers stay, and a fixture `tests/fixtures/v<N>.json` is added.
  `tests/file.rs` fails if a version has no fixture.
- A fixture, once added, is never changed: it is what a person's browser holds.
- A file is read by applying operations, so reading checks it as editing would.
- A change here is made only when a requirement needs it (`docs/decisions/0008-no-person-reviews.md`).

## Recipes

**Add an operation**

1. A variant in `Op` (`src/op.rs`), with a doc comment saying what it does.
2. Its arm in `Workbook::apply` (`src/workbook.rs`): checks first, then the change.
3. Tests in `tests/workbook.rs`: what it does, and each way it is refused (in
   `a_refused_operation_changes_nothing` too). A sample of it in `samples` in
   `tests/reverse.rs`, which fails for an operation without one.
4. Its reverse comes by itself, unless it changes a part of a sheet or the workbook that
   nothing kept yet: then that part goes in `SheetParts` (`src/restore.rs`), with how it is put
   back, and in `sheet_diff` and `partial` (`src/reverse.rs`). If it touches only cells and is
   made often, `Workbook::widen` can keep only those cells before it.
5. `UPDATE_SCHEMA=1 cargo test -p usual-core --test schema` writes the operations' JSON
   Schema again (`packages/core/schema/`), then `pnpm fix` formats it.
6. If it adds something to a workbook that its file does not hold yet, the file format needs a new
   version (above). An operation's shape is the users' data too, once shipped: changes are
   kept as envelopes in the browser (0012), so a change to it must still read the old shape.
7. The TypeScript type comes by itself; use it from `packages/core` and the app.

**Add a kind of cell value**: a variant of `Value` (`src/cell.rs`), how an input becomes it in
`Value::parse`, tests in `cell.rs`, and how the app shows it (`apps/web/src/sheet/Grid.tsx`,
`display`).
