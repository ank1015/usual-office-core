# 0016: A file's history: what each change did, said by the engine, kept by its room

Excel's Show Changes lists each change to a file, newest first: who made it, when, and what it
did, in words ("Merged Sheet1 B2:K10") and, for a cell, from what to what. This settles how a
server file's history is made, kept and read (`GET /api/files/:id/history`, the types in
`packages/core/src/history.ts`), on top of the room of [0013](0013-rooms-and-sharing.md) and the
reverses of [0012](0012-changes-and-reverses.md).

**Decided.**

- **The engine says what a change did**, as it applies it: `Workbook::apply_envelope_summarized`
  (`crates/core/src/history.rs`; `applyEnvelopeSummarized` in `packages/core`) gives what
  `apply_envelope` gives, and the change's summary. It is worked out from the workbook before the
  change (names, the objects an operation names, what the cells it may change showed), the
  operations, and what applying them reversed: the inputs a `restore` puts back are exactly the
  cells whose inputs changed, and its other parts say whether formats or validation did.
  - Cells whose inputs changed (typed, cleared, pasted, filled, sorted, duplicates removed, text
    split, flash fill, an undo's) are one item per sheet: the range around them, how many, and
    the first 20 in reading order, each before and after (its input as the formula bar shows it,
    and its value as the cell does). Everything else is said in Excel's words, one item for each
    operation, with formats (and validation) of a sheet said once, around all of them, and only
    when they changed: a paste is its cells, and "Formatted" only when it changed formats.
  - Bounded whatever the change: 20 cells listed, the rest counted; what cells showed before is
    read from at most 1,000 of each sheet's cells the change may touch, in reading order, so
    those listed are among them unless more than 1,000 unchanged ones come first (then a value is
    shown as typed, a formula as written); at most 50 items; inputs, values and names cut at 255
    characters. A million cells cleared reads 1,000 values and lists 20.
  - A change that changed nothing says nothing; working formulas out again (`calculate…`) and
    `setSheetSize` (every sheet is already as large as Excel's) say nothing.
  - Where it was made, for finding changes: each item's sheet and range, as the cells were placed
    then (rows inserted: those rows; a cell typed: the cell; a format: its range), or the sheet
    alone for what is of no cells (frozen panes, page setup, the filter's sort). Defined names and
    the calculation mode are of no sheet.
- **An undo says it is one**: the envelope has an optional `undo: true`, which the app's undo
  sets (`apps/web/src/sheet/changes.ts`, `editor.tsx`); left out, as before, in every other
  change. Redo is not marked: it makes the change again. **Restoring a version** is a change
  with `replaceWorkbook`.
- **The room keeps it** as it places a change, in two tables of its SQLite, made as its others
  are (`CREATE TABLE IF NOT EXISTS`): `summaries` (the change's ID, time, author, items, undo,
  restore) and `touches` (its sheets and ranges). History is read from them alone, never from
  the envelopes.
- **Changes placed before summaries were kept** get theirs the first time history reaches them:
  the room applies again, from the snapshot before them, one snapshot's changes (at most 200 or
  about 1 MB, as snapshots are kept), keeps their summaries, and answers `pending`; the Worker
  asks again, at most 40 times a request, then answers 503 with `Retry-After`. Each call is one
  snapshot's work, so it stays within a Durable Object request's CPU, whatever the room's size.
  The newest page of a room needs only its newest snapshot's changes.
- **Reading it**: anyone who may open the file (an account with access, a guest by its link);
  401 signed out, 404 without access, 400 for a query that is not one (`range` without `sheet`,
  a `limit` or `before` that is not a whole number from 1, an address that is not one). `limit`
  over 200 is 200.

**Why.**

- In the engine, so that every copy says the same of a change, the app can use the same code
  (for a file not on the server, or to say a change before it is sent), and it is tested natively
  with every operation (`tests/reverse.rs` says every sample; `tests/history.rs`).
- From what the change reversed rather than by comparing the workbook before and after: the
  reverse already names exactly what changed, at no cost beyond applying it.
- Kept as it is placed: a history page is then a query, and one change's summary is worked out
  once, by the room that applied it anyway.
- An undo cannot be told from what it does: undoing rows inserted deletes them, as deleting rows
  does. Only the app knows; an optional field changes nothing for envelopes already kept, which
  still read, and an older engine never sees one (a device newer than the server waits, 0013).

**Not chosen.**

- **Summaries worked out when history is read**, by applying every change again: a page of the
  newest changes of a long history would apply all of them.
- **The app sending its own summary**: the room would keep what any device claims, as it would
  an author (0013).
- **Comparing every cell before and after**: proportional to the workbook, not the change.
- **Telling undo by its operations** (a `restore`): redo is one too, and the undo of rows inserted
  is a `deleteRows`.

**What it means.**

- A new operation needs its words in `pieces` (`crates/core/src/history.rs`), which names every
  operation, so the engine does not build without them; `every_operation_is_said`
  (`tests/reverse.rs`) checks its sample says something when it changed something.
- The `undo` field is part of the envelope's shape, the users' data: kept as it is.
- The room's `summaries` and `touches` are the users' data as its other tables are; a change to
  what a summary holds must still read the earlier ones, or work them out again.
