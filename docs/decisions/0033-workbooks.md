# Workbooks

A workbook is the file people make, open, name and delete. It holds one or more documents, in
an order, shown as tabs at the bottom left of the status bar. Later it holds sheets and other
kinds too, as the closed product's workbook does. Data links work within one workbook
(decision 0032). The specification is `spec/docs/workbooks.md`.

- **Each document stays its own record.** The browser database keeps one record per document,
  as now. A document that belongs to a workbook names it: `book` (the workbook's ID), `bookName`
  and `tab` (its place among the tabs). Typing saves only the document being edited, and each
  document keeps its own undo and Show Changes history.
- **A document with no `book` is a workbook of its own.** Its workbook's ID is its own ID and its
  workbook's name is its own name. Documents saved before workbooks existed open as one-document
  workbooks, with nothing rewritten. A workbook's ID is the ID of its first document, so the ID of
  such a workbook stays the same when a second document is added to it.
- **The database stays at version 1.** No store is added. Opening a new version closes the
  connection of a tab still running the previous build, and every save there then fails (commit
  d7de988). A previous build lists each document as a file of its own and keeps saving it.
- **What is the file's belongs to the workbook:** its name in the title bar, Home's list, New,
  Open, Rename, Delete, Create a Copy and File › Info. What is a document's stays with the
  document: its ribbon, pages, undo, comments, Show Changes, Print and Export. Download and Export
  write the document showing, as a Word file holds one document.
- **The engine is unchanged.** Each tab is an engine `Document`. A workbook is the app's group of
  them. One engine workbook with one history comes with sheets, where formulas need it.
- **Links stay inside the workbook.** A reference is `{ file, part, at, shown }` with `file` the
  workbook's ID and `part` the document's ID. A link names a document by its ID, so renaming or
  moving a tab keeps it. A reference without `part`, written before workbooks, names the document
  by `file`. A link to a document in another workbook is not resolved: it keeps its cached value
  and says the document is not in this workbook.

Considered and rejected:

- One record per workbook holding every document: each keystroke's save would write all of them.
- A store of workbook records: it needs database version 2 (above).
- Links across workbooks: they need access checks and a file picker over every workbook. Kept
  inside one workbook, a link's source is always at hand and moves with the work. The reference
  shape still has `file`, so links across workbooks can come later without changing it.
