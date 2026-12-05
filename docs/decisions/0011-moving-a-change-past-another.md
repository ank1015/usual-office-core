# 0011: Moving a change past another made at the same time

This settles what [0009](0009-collaboration.md) and the plan's phase 2 left open: how an
operation is moved past one placed before it in the order.

**Decided.**

- **One function**, `Workbook::transform(op, past)` (`crates/core/src/transform`), read in the
  workbook both were made on. Each operation says once what it names (its sheet, cells, ranges,
  rows and columns, objects, formulas), in one match with no catch-all; how each kind of place
  follows a change is written once. A new operation does not compile until it says what it
  names.
- **What moves places:** rows, columns or cells inserted or deleted (a table's rows and columns,
  and copied cells inserted, too), a sheet removed or renamed, an object removed. Past anything
  else an operation is applied as it is: where both change the same thing, the later in the
  order wins. Sorting is not structural: what a sort moves, others still name by place.
- **Gone is dropped.** An operation on a deleted cell, a removed sheet or object, or a comment
  whose thread or cell went, comes back as none. A range partly deleted shrinks, as a reference
  to it does; one with rows inserted in it grows, as a format already there does. Rows inserted
  among those deleted, hidden or given a size are not: that operation is split around them.
  A range torn by cells moved in some of its columns is acted on piece by piece.
- **Ties:** of two insertions at one place, the later in the order goes after (below, right of)
  the earlier. Rows inserted where others were deleted go where those were.
- **Formulas** typed at the same time are rewritten as the engine rewrites those in the
  workbook, so they still read the cells they named; past a rename, they name the sheet by
  its new name. Past a removed sheet, a cell's formula keeps its name (it reads `#REF!`, and a
  sheet of that name added later again), as the engine keeps it; a name's or a rule's becomes
  `#REF!`, as the engine makes it.
- **Undo and versions** (the `restore` and `replaceWorkbook` of
  [0012](0012-changes-and-reverses.md)). A restore names parts of sheets exactly as they were
  (rectangles to take out, all of a sheet's merges, its rows' runs, objects whole), so it is
  not moved place by place: past a change that moves or takes away places, it and the change
  are applied to copies of the workbook in both orders, and the moved restore is what differs,
  found as a reverse is. It then ends the workbook as applying it first would; what it puts
  back that the change took away (a deleted row's cells, a removed sheet's parts) is dropped
  with it, and a restore left with nothing is dropped. A sheet the change removed is not
  dropped again. When the change would be refused after it (it puts back a merge the change
  cuts), it is left as it is, for the engine. Past anything else it is applied as it is, as
  any operation is: past a format set at the same time on the rectangles it takes out, it no
  longer fits and is refused (what undo does then is phase 2's to settle). A restore past a
  replaced workbook is dropped: what it put back was of the workbook that was. A replaced
  workbook names no place and is moved past anything unchanged; past it, an operation on a
  sheet the file does not have is dropped (its sheets are read without the rest of it), and
  one on an object it does not have is left for the engine to refuse. Past a restore, an
  operation on a sheet it drops, or on an object it leaves out of what it puts back, is
  dropped; formulas are kept as written, as the engine keeps them.
- **Objects** keep their place as the engine keeps them: a chart, a drawing over cells, a pivot
  table and a slicer move with their cell, and to the next when it is deleted; they are not
  dropped for their place. A table removed leaves its cells: deleting its rows or columns is
  deleting those cells, naming one of its columns is typing into its header cell.

**Why.**

- The aim is that the moved operation does what its author meant, and that it ends the workbook
  as it would have ended had it been made first and the change applied after it. The tests
  check this for every operation past every kind of change, and on random workbooks.
- Dropping what is gone, and shrinking what is partly gone, is what a spreadsheet already does
  to references and objects when rows go; doing the same keeps one set of rules.
- The server's order makes every copy the same whatever the transform does. So it need not
  give the same workbook in both orders (it does for whole rows and columns, for what was
  typed), only one the author meant.

**Not chosen.**

- **Refusing an operation whose target is gone** and letting the engine refuse it: it would be
  refused everywhere alike, but a deletion with rows inserted in it would then delete those
  too, and a table's deletion would be lost with the table.
- **The earlier insertion going after** on a tie: either ends every copy the same; this one
  puts insertions at one place in the order they were placed, each after the one before it.

**What it means.** Where a moved operation does not end the workbook as making it first would,
it is by design, and the tests list it (`differs_by_design` in `crates/core/tests/transform`):

- a copy of a sheet (Duplicate, Paste Sheet) is of the sheet as it is when made, and a
  workbook replaced replaces what was done before it too;
- sorts, Remove Duplicates, Flash Fill, Text to Columns and Auto Outline read the cells: moving
  the cells first changes what they read;
- a merge keeps its top-left input: deleted first, the next one is kept, not none;
- checkboxes and formats are given to rows inserted among them, as a format is; what a format,
  a rule or a group does next to others (joining them, growing at their edge) depends on them;
- copied cells are put down whole; borders on the edges of cells that move or are deleted, and
  the pieces of a validation rule cut by a new one, are written as the engine writes them, which
  is not the same in both orders;
- of two structural changes, cells moved in some columns do not move whole rows, and a range's
  references in a formula are not the same in both orders.
