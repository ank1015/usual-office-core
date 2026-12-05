# 0012: Reverses from what changed; stored changes are the users' data

This settles what the collaboration plan's phase 1 left open (see
[0009](0009-collaboration.md) and [the plan](../plans/collaboration.md)).

**Decided.**

- **The engine makes every reverse, one way for all operations.** Before a change, it keeps
  the parts of the workbook the change may touch (the cells of its ranges for the edits made
  most, typing among them; all of it for the rest); after it, what differs is one `restore`
  operation holding only that, as it was: the inputs of the cells changed, the format
  rectangles replaced, the objects altered (each whole, by ID), a sheet removed. Rows,
  columns and cells inserted or deleted are reversed by the opposite operation instead
  (`deleteRows` for `insertRows`), then a `restore` of what it does not bring back, found by
  trying it on a copy. A reverse is applied as a change like any other; its reverse is redo.
- **Restoring a version is an operation**, `replaceWorkbook`, carrying the file. Its reverse
  is the `restore` of what it replaced, not a second whole file.
- **The random functions start from the change**: applying an envelope seeds them from its
  ID, so copies given the same envelopes give the same `RAND()`.
- **A spreadsheet is stored as a saved copy and the envelopes after it.** The editor renews
  the copy every 500 changes or 2 MB of them, with each version kept, on opening a file with
  changes after its copy, and on leaving it. A version is a saved copy, as in database
  version 4.

**Why.**

- One way to reverse all 110 operations, rather than 110 reverses written by hand, each a
  chance to differ from what its operation does: a test applies every kind of operation and
  its reverse, and the engine's own tests check every operation they apply.
- A reverse that names what it puts back (cells, rectangles, IDs) can later be moved past
  others' changes as any operation is (phase 2). A whole copy of the workbook could not.
- Typing then saves a change of a few hundred bytes, not the whole file.

**Not chosen.**

- **A reverse written for each operation**: more code, and nothing checks it but its tests.
- **Keeping a copy of the workbook for undo**, as before: it cannot be moved past others'
  changes, and is the size of the workbook.
- **Versions as points in the list of changes**: they would keep every change between
  versions, and a version could no longer be read without the engine.

**What it means.**

- The envelopes in IndexedDB are the users' data, as the file is (0004): an operation's
  shape, once shipped, must still be read, or be read by a new reader as the file's versions
  are.
- A new part of a sheet must be put back by `restore` (`crates/core/src/restore.rs`) and
  found by the diff (`reverse.rs`), or undo will not put it back: `tests/reverse.rs` and the
  `verify-reverse` feature fail when it is not.
