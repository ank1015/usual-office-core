# Workbooks

A workbook is the file people make, open, name and delete. It holds one or more documents, in
an order, shown as tabs at the bottom left of the status bar. Later it holds sheets and other
kinds too, as the closed product's workbook does. Data links work within one workbook
(decision 0032). The specification is `spec/docs/workbooks.md`.

- **Each document stays its own record.** The browser database keeps one record per document,
  as now. A document that belongs to a workbook names it: `book` (the workbook's ID), `bookName`
  and `tab` (its place among the tabs). Typing saves only the document being edited, and each
  document keeps its own undo and Show Changes history.
- **Groups are a field of each document.** A document in a group carries `group: { id, name }`;
  a group exists while some document carries it, so it needs no record of its own, and its
  documents are kept next to each other in `tab` order (DOCS-BOOK-008).
- **No compatibility with documents saved before workbooks.** Every document record names its
  workbook; a record without one is not listed or opened. The app had no users to keep.
- **The database stays at version 1.** A document record carries its workbook, so no store is
  needed, and a new version would close the connection of a tab still running the previous build.
- **What is the file's belongs to the workbook:** its name in the title bar, Home's list, New,
  Open, Rename, Delete, Create a Copy and File › Info. What is a document's stays with the
  document: its ribbon, pages, undo, comments, Show Changes, Print and Export. Download and Export
  write the document showing, as a Word file holds one document.
- **The engine is unchanged.** Each tab is an engine `Document`. A workbook is the app's group of
  them. One engine workbook with one history comes with sheets, where formulas need it.
- **Links stay inside the workbook.** A reference is `{ file, part, at, shown }` with `file` the
  workbook's ID and `part` the document's ID. A link names a document by its ID, so renaming or
  moving a tab keeps it. A link whose `file` is another workbook is not resolved: it keeps its
  cached value and says the document is not in this workbook.

Considered and rejected:

- One record per workbook holding every document: each keystroke's save would write all of them.
- Links across workbooks, now or later: they need access checks and a file picker over every
  workbook. Kept inside one workbook, a link's source is always at hand and moves with the work.
  The reference keeps `file` only to tell a link from another workbook (an imported Word file's)
  and refuse it.
