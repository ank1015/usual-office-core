# Data links

A file shows data from another part of its workbook through a link (decisions 0032 and 0033). This
specification covers every kind of part. Version 1 implements documents as sources and consumers,
within one workbook. The sheet items are reserved so the shapes do not change when sheets come.

## The reference

### LINK-REF-001: A reference

A reference is `{ file, part?, at, shown }`:

- `file`: the workbook's ID (DOCS-BOOK-001). It never changes when the workbook is renamed.
- `part`: the ID of the document or sheet in the workbook. It never changes when the part is
  renamed or moved. A reference written before workbooks has no `part`: its `file` is the
  document's ID.
- `at`: where in the file. Either `{ anchor }`, the ID of an anchor in the source (LINK-ANCHOR-001),
  or an address in the kind's own form: `{ range: 'B4:D20' }` for a workbook. A document has no
  address form; a link into a document always names an anchor.
- `shown`: the text form (LINK-REF-002) as it was last displayed. It is used for display and
  recovery only, never for resolving.

A link written by the app's commands always uses `{ anchor }`. A typed address in a workbook is
kept as typed and moves only as Excel's external references do.

### LINK-REF-002: The text form

The text form names a reference the way Excel names a place in its own workbook: the part's name,
then for a sheet `!` and the address; for an anchor, `#` and the anchor's name.

- `'Q3 report'#Revenue summary`, `Notes#Intro`: the anchor named "Revenue summary" in the document
  "Q3 report", or "Intro" in "Notes".
- `Summary!B4:D20`, `'Cost plan'!B4`: a sheet's range or cell (reserved).

A part name with spaces or punctuation is quoted with `'`, and a `'` in it is doubled. The older
form `[Q3 report]#Revenue summary` is still read when typed. Entering a text form resolves the
names to IDs in this workbook at once. A name that matches no document or anchor in it is refused
with the error of LINK-ERROR-001.

### LINK-REF-003: Renamed and moved

Renaming the workbook or the source document, moving its tab, renaming an anchor, or moving the
anchored text keeps every link working. The next resolution updates `shown`.

## Anchors

### LINK-ANCHOR-001: An anchor

An anchor is a named place in a source file with an ID that is unique in the file and never
reused:

- In a document: a bookmark (a range from `{ paragraph, at }` to `{ paragraph, at }`, moving with
  edits as comment ranges do), a heading's automatic anchor, or a table's block ID.
- In a workbook (reserved): a defined name over a cell or range, which moves with inserted and
  deleted rows and columns.

An anchor's ID and its display name are separate. Hidden anchors, which links create, have names
starting with `_Ref` and are not shown in the Bookmark dialog unless "Hidden bookmarks" is checked.

### LINK-ANCHOR-002: Making a link creates an anchor

"Copy Link" on a selection creates a hidden anchor around the selection, unless the selection is
exactly an existing anchor: a bookmark, a heading, or a whole table. In that case the existing one
is used. Creating the anchor is an ordinary, undoable edit of the source. Undoing it leaves any link
already made with the error `missingAddress`.

### LINK-ANCHOR-003: Anchors in Word files

Text ranges are Word bookmarks (`w:bookmarkStart`, `w:bookmarkEnd`). Hidden bookmarks keep
their `_Ref` names. A whole table uses its native block ID. Importing a Word file creates a new
local file. It keeps bookmark IDs written by the app and assigns IDs to other bookmarks and tables.

## Values

### LINK-VALUE-001: Three kinds of value

Resolving a reference gives one value:

- `{ type: 'text', paragraphs: [{ text, style? }] }`: text from a document, by paragraph, with the
  paragraph's style name.
- `{ type: 'value', value, format? }`: one number, string, boolean, or date (an ISO 8601 string,
  with `format: 'date'`). `format` is the source's display format, such as a number format.
- `{ type: 'table', columns, rows }`: `columns` is `[{ name }]` and `rows` is an array of rows of
  `{ text, value? }` cells.

### LINK-VALUE-002: What each source gives

- A document anchor over text gives `text`. Notes, comments, deleted suggestions and hidden text are
  left out; inserted suggestions are included. Inline pictures and other objects become U+FFFC and
  are left out of `text`.
- A document anchor over one whole table gives `table`. The first row gives the column names if the
  table repeats it as a header row; otherwise the columns are named `Column 1`, `Column 2`, ….
  Merged cells repeat their text in the first cell only.
- A link object inside the anchored text contributes its cached value. Resolving never follows links
  further than one file.
- A workbook cell gives `value`, a range or a table gives `table` (reserved).

### LINK-VALUE-003: The engine computes values

`document.linkValue(anchor)` returns a value (LINK-VALUE-001) or the error `missingAddress`. It is
a pure function of the document, defined in the Rust engine, and tested there.

## Links in a document

### LINK-DOC-001: An inline link

A run may be a link object: `{ kind: 'link', link, cached, checked, error? }`. `link` is a
reference (LINK-REF-001), `cached` is the last value, `checked` is the time it was last resolved,
and `error` is the last error (LINK-ERROR-001). It shows its cached value as text in the run's
marks:

- A `text` value is shown as its paragraphs joined by a line break.
- A `value` is shown in its `format`.
- A `table` value cannot be inline: the link shows its `shown` text and the error `wrongKind`.

The text is not editable. The caret moves over it as one character, and selecting it selects the
whole link, shaded grey as Word shades a field. Typing over a selected link replaces it.

### LINK-DOC-002: A linked block

A block `{ kind: 'linked', id, link, cached, checked, error?, style? }` shows a `table` value as a
table in the table style `style` (Table Grid when left out), or a `text` value as its paragraphs in
their styles (Normal when the style is missing in this document). Its contents are not editable.
Selecting into it selects the block. Table Design's style and style options apply to a linked table.

### LINK-DOC-003: Operations

- `insertText` with a link object, and `insertParagraphs` with a linked block, put links in.
- `setLink { object or block, link }` changes the source, and clears `cached` until it is resolved.
- `refreshLink { object or block, cached, checked, error? }` writes a new value. Applying the same
  value again changes nothing.
- `breakLink { object or block }` replaces an inline link with its cached text as ordinary runs, in
  the link's marks, and a linked block with ordinary paragraphs or an ordinary table with the
  same contents.

An inline target is `{ object: { paragraph, at } }`. A block target is `{ block: id }`.
Each operation gives back its reverse (DOCS-MODEL-006).

### LINK-DOC-004: In the file

Version 1 keeps link objects and linked blocks with their references, cached values, `checked` and
`error`. A file with links opens and shows its cached values without any other file.

### LINK-DOC-005: In Word files

A link is written as a content control (`w:sdt`) whose `w:tag` is `usual-office-link:` followed
by the reference as JSON. It is locked against editing (`w:lock w:val="sdtContentLocked"`), and its
content is the cached value as Word text or a Word table. Word shows and prints the cached value
and keeps the control. Reading a control with that tag restores the link, with `checked` from the
file. Other Word `LINK` and `INCLUDETEXT` fields are read as their shown text and counted as left
out (DOCS-FILE-008).

## Resolving and updating

### LINK-RESOLVE-001: The resolver

The app resolves references through one interface:

- `get(reference)`: the current value, or an error.
- `watch(reference, onChange)`: calls `onChange` when the source is saved with a different value.
  It returns a function that stops watching.
- `list(document)`: the places in a document of this workbook that can be linked: its anchors with their names and kinds,
  its headings, and its tables, in order.
- `anchor(document, place)`: makes or finds the anchor for a place (LINK-ANCHOR-002) and returns its
  reference.

The local resolver is part of the open core. It reads the workbook's documents from the browser's
document store,
computes values with the engine (LINK-VALUE-003) and hears about saves from this tab and other tabs
through a `BroadcastChannel` that announces `{ file, updatedAt }`. It needs no network. A cloud
resolver for shared files implements the same interface outside this repository.

### LINK-RESOLVE-002: Live where seen

While a file is open, the links on its visible pages watch their sources. A watched source saved
with a different value updates the link within one second (LINK-DOC-003 `refreshLink`). Links that
are not visible are resolved when they come into view. Opening a file resolves the links on its
first visible pages only. Resolving never blocks typing, and many links in one source are read with
one read of that file.

### LINK-RESOLVE-003: Updates are not edits

An update from the source does not add an undo step and is not a suggestion in Suggesting mode.
In Viewing mode, updated values are shown but not saved. A source that is open in another tab is
read as last saved there.

### LINK-RESOLVE-004: Update now

Selecting a link and pressing F9, or choosing "Update Link" from its right-click menu, resolves it
at once, visible or not. File › Info › "Edit Links to Files" updates the links chosen there
(LINK-UI-004). An update the person asked for is one undoable step.

## Errors

### LINK-ERROR-001: What can go wrong

A link that cannot be resolved keeps its cached value, and records one error:

- `missingFile`: the workbook has no document with the reference's ID, because it was deleted or
  is in another workbook.
- `missingAddress`: the file has no such anchor, part or address.
- `noAccess`: the resolver cannot read the file. The local resolver never gives this; a cloud
  resolver does.
- `wrongKind`: the value cannot be shown in this place, such as a table inline.
- `cycle`: resolving would read the consumer's own link, directly or through the source's cached
  link objects.

### LINK-ERROR-002: How an error shows

A link with an error shows its cached value (or its `shown` text when it never had one), with a
small warning mark. Hovering over it or selecting it gives the error in words: "Q3 report is not in
this workbook.", "Revenue summary is no longer in Q3 report.", "You don't have access to Q3 report.",
"A table can't be shown inline.", or "This link refers to itself.". An update that succeeds clears
the error.

## In the app

### LINK-UI-001: Copy Link

In a document, the right-click menu over a selection, a heading or a table has "Copy Link". It makes
the anchor (LINK-ANCHOR-002) and puts on the clipboard:

- the reference as `application/x-usual-office-link`;
- the address of the place in the app (`#/book/<workbook>/<document>?at=<anchor>`) as plain text;
- the selection as HTML for ordinary paste.

Opening the app's address scrolls to the anchor and selects it.

### LINK-UI-002: Paste Link

Pasting a link copied in the same workbook offers Word's paste options plus "Link" (the "Keep Source Formatting and
Link" icon), and Ctrl+Alt+V's Paste Special lists "Paste Link". Pasting a link into text inserts an
inline link, unless the value is a table or more than one paragraph, in which case a linked block
goes at the paragraph's place. Pasting into a table cell inserts an inline link. Ordinary paste of
the same clipboard pastes a copy, with no link, and so does any paste of a link copied in another
workbook.

### LINK-UI-003: Insert Linked Content

Insert › "Linked Content" opens a dialog listing this workbook's documents (with search), and for
the chosen document the places from `list()`: headings, bookmarks and tables, with a preview of the value.
The person can also type a text form (LINK-REF-002). "Insert" puts the link at the caret as in
LINK-UI-002.

### LINK-UI-004: Edit Links to Files

File › Info › "Edit Links to Files" lists the document's links: source (the `shown` text), kind,
the time last updated, and status (Up to date, Out of date, or the error). For the chosen links it
has "Update Now", "Open Source" (shows the source document's tab, at the anchor), "Change Source" (the
dialog of LINK-UI-003), and "Break Link" (LINK-DOC-003). Each is one undoable step.

### LINK-UI-005: A link's right-click menu

The right-click menu on a link has "Update Link", "Open Source", "Edit Links to Files…",
"Copy" and "Break Link", in Word's style (the shared context menu).

## Sheets (reserved)

### LINK-SHEET-001: Cells and ranges as sources

A sheet source gives `value` for one cell and `table` for a range, a Sheet Table, or a defined
name over a range. "Copy Link" on cells creates a hidden name (`_Link…`) over them. Formats travel
as `format`.

### LINK-SHEET-002: Links in cells

A cell can hold a link as its formula (`='Q3 report'#Revenue summary`, or `=Summary!B4`). A `value` fills the cell. A `table` spills into the cells below and to the
right, as a dynamic array does. A `text` value fills the cell with its paragraphs joined by line
breaks. In .xlsx, a link is an external reference, with its cached value as Excel keeps one.
