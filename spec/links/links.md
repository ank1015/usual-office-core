# Data links

A part of a workbook shows data from another part of the same workbook through a link (decisions
0032, 0033 and 0034). Documents and sheets are both sources and consumers. Links never cross
workbooks.

A link crosses engines: a document's data shown in another document or in a sheet, or a sheet's
cells shown in a document. A sheet's data shown in another sheet is not a link but a formula
(`=Summary!B4`): every sheet of a workbook is in one spreadsheet engine, which recalculates it, moves
it with inserted rows and writes it to .xlsx as Excel does (LINK-SHEET-004). Both use the same names
(LINK-REF-002) and the same Copy and Paste Link.

## The reference

### LINK-REF-001: A reference

A reference is `{ file, part?, at, shown }`:

- `file`: the workbook's ID (DOCS-BOOK-001). It never changes when the workbook is renamed.
- `part`: the ID of the document or sheet in the workbook. It never changes when the part is
  renamed or moved.
- `at`: where in the file. Either `{ anchor }`, the ID of an anchor in the source (LINK-ANCHOR-001),
  or an address in the kind's own form: `{ range: 'B4:D20' }` for a sheet. A document has no
  address form; a link into a document always names an anchor.
- `shown`: the text form (LINK-REF-002) as it was last displayed. It is used for display and
  recovery only, never for resolving.

A link written by the app's commands always uses `{ anchor }`. A sheet address typed as a link's
source (LINK-UI-003) is kept as typed: it does not move when rows are inserted in the sheet.

### LINK-REF-002: The text form

The text form names a reference the way Excel names a place in its own workbook: the part's name,
then for a sheet `!` and the address; for an anchor, `#` and the anchor's name.

- `'Q3 report'#Revenue summary`, `Notes#Intro`: the anchor named "Revenue summary" in the document
  "Q3 report", or "Intro" in "Notes".
- `Summary!B4:D20`, `'Cost plan'!B4`: a sheet's range or cell.
- `Summary#Totals`: the defined name or Sheet Table "Totals" of the sheet "Summary". A hidden
  `_Link` name (LINK-ANCHOR-001) is shown as the cells it is over, `Summary!B4:D20`.

A part name with spaces or punctuation is quoted with `'`, and a `'` in it is doubled. Entering a text form resolves the
names to IDs in this workbook at once. A name that matches no document, sheet or anchor in it is
refused with the error of LINK-ERROR-001. Documents and sheets share one set of tab names
(DOCS-BOOK-001), so a name finds one part.

### LINK-REF-003: Renamed and moved

Renaming the workbook or the source document or sheet, moving its tab, renaming an anchor, or moving
the anchored text or cells keeps every link working. The next resolution updates `shown`.

## Anchors

### LINK-ANCHOR-001: An anchor

An anchor is a named place in a source file with an ID that is unique in the file and never
reused:

- In a document: a bookmark (a range from `{ paragraph, at }` to `{ paragraph, at }`, moving with
  edits as comment ranges do), a heading's automatic anchor, or a table's block ID.
- In a sheet: a defined name over a cell or range, or a Sheet Table. Both move with inserted and
  deleted rows and columns, as Excel's names do.

An anchor's ID and its display name are separate. Hidden anchors, which links create, have short
names that read in a link's text form: `_Ref1`, `_Ref2`, … in a document and `_Link1`, `_Link2`, …
in a sheet, each the smallest number no bookmark or name of that file has (without case). Their
IDs stay unique and never change; anchors made before keep the names they have. A document's are not shown in the
Bookmark dialog unless "Hidden bookmarks" is checked; a sheet's are hidden names, shown nowhere
(not in the Name Box, Name Manager or formula autocomplete) and kept as hidden names in .xlsx.

### LINK-ANCHOR-002: Making a link creates an anchor

"Copy Link" on a selection creates a hidden anchor around the selection, named as LINK-ANCHOR-001
says (a link to it then reads `'Q3 report'#_Ref1`), unless the selection is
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
- `{ type: 'value', value, format?, text? }`: one number, string, boolean, or date (an ISO 8601
  string, with `format: 'date'`). `format` is the source's display format, such as a number format.
  `text` is the value as the source shows it (`$1,200.00`, `12%`, `#DIV/0!`); a consumer that shows
  text shows `text` when there is one.
- `{ type: 'table', header, columns, rows }`: `columns` is `[{ name }]` and `rows` is an array of
  rows of `{ text, value? }` cells. `header` is true when the names are the source's own header
  row; when false they are made up (`Column 1`, `Column 2`, …) only so that every column has a
  name, and no consumer shows them. A value cached before `header` was kept has none: its names
  are a header row unless they are exactly `Column 1`, `Column 2`, ….

### LINK-VALUE-002: What each source gives

- A document anchor over text gives `text`. Notes, comments, deleted suggestions and hidden text are
  left out; inserted suggestions are included. Inline pictures and other objects become U+FFFC and
  are left out of `text`.
- A document anchor over one whole table gives `table`. The first row gives the column names, with
  `header` true, if the table repeats it as a header row; otherwise `header` is false and every
  row is a row.
  Merged cells repeat their text in the first cell only.
- A link object inside the anchored text contributes its cached value. Resolving never follows links
  further than one file.
- A sheet cell, or a name over one cell, gives `value`; a range, a name over a range, or a Sheet
  Table gives `table` (LINK-SHEET-001).

### LINK-VALUE-003: The engines compute values

`document.linkValue(anchor)` and `workbook.linkValue(sheet, at)` return a value (LINK-VALUE-001) or
the error `missingAddress`. Each is a pure function of the document or the workbook, defined in its
Rust engine, and tested there.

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
their styles (Normal when the style is missing in this document). A table is its rows, with its
column names first as the table's header row only when the value has a header row
(LINK-VALUE-001); breaking the link keeps those rows. Its contents are not editable.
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
content is the cached value as Word text or a Word table, a header row as Word's repeated header
row (`w:tblHeader`), which reading the table back takes as the column names. Word shows and prints the cached value
and keeps the control. Reading a control with that tag restores the link, with `checked` from the
file. Other Word `LINK` and `INCLUDETEXT` fields are read as their shown text and counted as left
out (DOCS-FILE-008).

## Resolving and updating

### LINK-RESOLVE-001: The resolver

The app resolves references through one interface:

- `get(reference)`: the current value, or an error.
- `watch(reference, onChange)`: calls `onChange` when the source is saved with a different value.
  It returns a function that stops watching.
- `list(part)`: the places in a document or sheet of this workbook that can be linked, in order: a
  document's anchors with their names and kinds, its headings and its tables; a sheet's Sheet
  Tables and visible defined names.
- `anchor(part, place)`: makes or finds the anchor for a place (LINK-ANCHOR-002, LINK-SHEET-001) and
  returns its reference.

The local resolver is part of the open core. It computes values with the engines (LINK-VALUE-003).
A source open in this page is read as it is now: the workbook's sheets engine and its open
documents, so a sheet's change reaches its links without waiting for a save. Other sources are read
from the browser's document store. It hears about saves from other tabs through a
`BroadcastChannel` that announces `{ file, updatedAt }`. It needs no network. A cloud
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

- `missingFile`: the workbook has no document or sheet with the reference's ID, because it was
  deleted or belongs to another workbook (a Word file's link, imported).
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

File › Info › "Edit Links to Files" lists the document's links in its order, in a list box with a
header row (Source, Type, Updated, Status), one line each: the source in the text form (`shown`),
cut with an ellipsis and whole in its tooltip; the type of value in words (Text, Value, Table); when
it was last updated, as a time today and a short date before; and the status (Up to date, Out of
date, or the error in red with a warning mark). Rows are chosen as in a list box: a click chooses
one, Ctrl or Cmd and a click adds or removes one, Shift and a click or an arrow extends, Ctrl+A
chooses all, and the arrows and Space move and choose. The first link is chosen when it opens.
Beside the list, stacked in Word's order, are "Update Now", "Open Source" (shows the source
document's tab, at the anchor), "Change Source" (the dialog of LINK-UI-003) and "Break Link"
(LINK-DOC-003), for the chosen links and disabled with none chosen; each is one undoable step.
Close is the dialog's default button.

### LINK-UI-005: A link's right-click menu

The right-click menu on a link has "Update Link", "Open Source", "Edit Links to Files…",
"Copy" and "Break Link", in Word's style (the shared context menu).

## Sheets

### LINK-SHEET-001: Cells as a source

- One cell, or a name over one cell, gives `value`: its value, its number format as `format`, and
  its text as the cell shows it as `text`. An error value gives `{ value: '#DIV/0!', text:
'#DIV/0!' }`. An empty cell gives the value `''`.
- A range or a name over a range gives `table` with `header` false and every row of the range as a
  row. A Sheet Table gives `table` with `header` true, its header row as the column names, its
  data rows, and its totals row when shown. Each cell is `{ text, value }`, `text` as
  the cell shows it. A merged area gives its text in its first cell only. Rows and columns that are
  hidden, or rows a filter hides, are left out.
- Only the shown text and number formats travel: fills, borders and fonts do not. A consumer's own
  style (a document's table style) decides how the value looks.

"Copy Link" on cells (Copy Link › To Range, and the cells' right-click menu) makes the anchor at
once: the Sheet Table or visible defined name the selection is exactly, or else a new hidden name
`_Link1`, `_Link2`, … over the selection. Making it is an undoable edit of the sheet (as
LINK-ANCHOR-002). It puts on the clipboard the reference, the address
`#/book/<workbook>/<sheet>?at=<anchor>` as plain text, and the cells as ordinary Copy does.

Ordinary Copy of cells also puts the reference `{ file, part, at: { range } }` on the clipboard.
Paste Link of it in a document makes the anchor then (as Copy Link does) and links to it.

### LINK-SHEET-002: Links in cells

A cell's formula can name a document's anchor as an operand: `='Q3 report'#Revenue summary`, or
`=LEN(Notes#Intro)`. An anchor's name with characters other than letters, digits, spaces, `_`, `.`,
`\` and `?` is quoted as a part's name is: `=Notes#'Results (2026)'`. The formula keeps the
reference (LINK-REF-001): the cell holds the document's and the anchor's IDs
(`='<document ID>'#'<anchor ID>'`), and shows the text form with the names as they are now. Its
value is the link's cached value:

- A `value` is the cell's value; a date is a date serial, as Excel stores one.
- A `text` value is a string, its paragraphs joined by line breaks.
- A `table` is an array: on its own as the formula it spills into the cells below and to the right,
  as a dynamic array does, its header row first when it has one (`header`); blocked, it gives
  `#SPILL!`. A table with no rows and no header row gives `#CALC!`, as Excel's empty array.
- A link never resolved gives `#N/A`; one that cannot be resolved keeps its cached value, and with
  no cached value gives `#REF!`. A link with an error shows Excel's error triangle in its cell; its
  tip gives the error in words (LINK-ERROR-002).

A name that is a sheet (`=Summary#Totals`) or an address in a document is refused as Excel refuses
a formula it cannot read, and so is a name that matches nothing, with the reason: "Summary is a
sheet: link to its cells with a reference, such as =Summary!A1.", "Q3 report is not in this
workbook." or "Revenue summary is no longer in Q3 report.". The edit stays open. Every link in the workbook to the same place shares one cached value,
kept once in the workbook with the reference, `checked` and `error` (as Excel keeps an external
link's cache).

### LINK-SHEET-003: Updating a sheet's links

Updates follow LINK-RESOLVE-002 to LINK-RESOLVE-004, for the links the shown sheet's formulas
name, while a sheet is shown: a new value is written into the workbook's cache, and the cells that
depend on it recalculate. An update from
the source is not an undo step and is applied in Viewing too. "Update Link" on a link cell's
right-click menu and Data › "Edit Links" update at once, as one undoable step.

Data › "Edit Links" (and "Edit Links" on a link cell's right-click menu) opens the dialog of
LINK-UI-004 for the links the workbook's formulas name, with "Update Now", "Open Source" and
"Break Link" (a formula has no Change Source). Its "Break Link" replaces every formula that uses the chosen links with its current
value, a spill with its values, as Excel's does; a value's number format stays with the cell.

### LINK-SHEET-004: Paste Link in a sheet

Paste Options and Paste Special in a sheet have "Paste Link":

- Cells copied from a sheet of this workbook paste as formulas, as Excel's Paste Link does: one
  cell as an absolute reference (`=Summary!$B$4`), a range as a relative reference in each cell
  (`=Summary!B4`). An empty source cell gives 0. These are formulas, not links.
- A document's link (LINK-UI-001) pastes as a link formula (LINK-SHEET-002) in the selected cell; a
  table spills from it.

Ordinary paste of either pastes values, with no link.

### LINK-SHEET-005: Sheets' links in a document

A document links to a sheet as to a document (LINK-DOC-001, LINK-DOC-002): a `value` inline in its
`text`, a `table` as a linked block in the document's table style. Insert › "Linked Content"
(LINK-UI-003) lists the workbook's sheets with their places from `list()`, and accepts a typed
address (`Summary!B4:D20`). "Open Source" shows the sheet's tab with the anchor's cells selected.

### LINK-SHEET-006: In .xlsx

A link formula is written as its cell's value: the cached value, or for a spill the cached values in
its cells, as constants Excel shows as they are. The formula and the workbook's link cache are kept
in a part of the file Excel ignores (`customXml/usualOfficeLinks.xml`), and reading the file
restores them; a file from elsewhere has
no such part. Hidden `_Link` names are written as hidden defined names. Formulas between sheets are
written as Excel's own.
