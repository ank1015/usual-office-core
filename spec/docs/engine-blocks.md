# Documents: blocks, other parts and objects (the engine)

Phase 3 of `docs/plans/docs.md`, decision 0030. What `spec/docs/engine.md` says still holds,
except where this changes it.

Stored data: file format

## The document

### DOCS-BLOCK-001: Blocks

`Workbook.doc(sheetId)` gives `{ page, blocks, header, footer, notes }`. `blocks` replaces
`paragraphs`: each block is a paragraph (as DOCS-MODEL-002, with `kind: 'paragraph'`), a table
(DOCS-TABLE-001) or a table of contents (DOCS-TOC-001). `header` and `footer` are lists of
paragraphs, empty when the document has none. `notes` is a list of `{ id, kind, paragraphs }`,
`kind` `'foot'` or `'end'`. A file of version 20 opens with its paragraphs as its blocks; a
change stored before (`insertParagraphs`, `setDoc { paragraphs }`, …) still applies as it did.

### DOCS-BLOCK-002: Paragraphs anywhere

Paragraph IDs are unique in the whole document: body, header, footer, cells and notes. Every
operation of `spec/docs/engine.md` that names a paragraph finds it wherever it is.
`insertParagraphs { after }` puts paragraphs after the block or paragraph `after`, in its list
(the body, a cell, the header, the footer or a note); `after: null` is the body's start, and
`{ in: 'header' | 'footer' | <cell or note ID> }` the start of that list. `removeParagraphs`
takes out paragraphs and blocks (a table, a table of contents) by their IDs. A cell, a note, and
a header or footer that has paragraphs keep at least one: taking out its last is refused, except
`setDocPart { part: 'header' | 'footer', paragraphs: [] }`, which takes out a header or footer.
`splitParagraph` and `joinParagraphs` work inside a list, never across two. `setDoc` takes
`blocks` (or `paragraphs`, as stored changes say).

### DOCS-BLOCK-003: Headers and footers

`setDocPart { sheet, part, paragraphs }` makes the header or the footer these paragraphs. They are
shown on every page, at `page.headerDistance` from the top and `page.footerDistance` from the
bottom (36 points each by default). Their paragraphs have the styles `Header` and `Footer`
(Calibri 11, no space before or after, line 1).

## Objects in text

### DOCS-OBJECT-001: Objects

A run may be an object: its text exactly one U+FFFC, with `object` one of:

- `{ kind: 'picture', format, bytes, width, height, alt? }`: `format` and `bytes` (base64) as a
  sheet's picture has them, `width` and `height` in points.
- `{ kind: 'page' }` and `{ kind: 'pages' }`: the page it is on, the number of pages.
- `{ kind: 'cell', ref }`: a cell's value, `ref` an address with its sheet (`Data!B2`).
- `{ kind: 'note', note }`: a note's reference, `note` its ID.

An object's run is never joined to another. `insertText` puts one in with `text: '￼'` and
`marks.object`; U+FFFC without an object, or an object with other text, is refused. Marks apply
to objects as to text (a page number in bold). `Workbook.docText(sheetId, ref)` gives a cell
object's value as its sheet shows it.

### DOCS-OBJECT-002: Notes

`insertNote { sheet, paragraph, at, note: { id, kind, paragraphs } }` puts a note's reference
at `at` and its paragraphs in `notes`. Taking out the reference (by `deleteText`, a paragraph
taken out, `setDoc`) takes out its note; undo puts back both. A note's number is its place among
the document's references of its kind, in order (`1`, `2`, … for footnotes; `i`, `ii`, … for
endnotes); `Workbook.doc()` gives each note its `label`.

### DOCS-OBJECT-003: Links

The mark `link` is a URL (`https:`, `http:`, `mailto:`, or `#` and a paragraph's ID for a place
in the document); others are refused. A link is shown in the style `Hyperlink` (`#0563C1`,
underlined) unless its marks say otherwise.

## Paragraphs and the page

### DOCS-PAGE-101: Page breaks

A paragraph's setting `pageBreakBefore: true` starts it on a new page.

### DOCS-PAGE-102: Page setup

`setDocPage { sheet, width?, height?, margins?, color?, border?, headerDistance?, footerDistance? }`
sets those of the page: sizes in points (each from 72 to 1584), margins that leave at least
72 points between them, `color` `#RRGGBB` or `null` (white), `border`
`{ style: 'single' | 'double' | 'dotted' | 'dashed', width, color, offset }` or `null`.

### DOCS-PAGE-103: Text columns

`setDocPage` sets `columns` as one field: `{ count, spacing, widths?, gaps?, line? }`, or
`null` for one column. Count is 1–45, spacing is a nonnegative number of points and
the gaps must leave room for text. Without widths the columns are equal. Otherwise
there is one positive width in points per column; they scale proportionally to fill
the space between the margins after spacing. With individual widths, optional `gaps` gives
each intervening space in points, one nonnegative value per gap. Invalid settings fail with `invalid_doc`.
`columnBreakBefore` on a paragraph starts it in the next column. A page break takes precedence.
Files with either setting use at least version 23; older files open with one column.

## Tables

### DOCS-TABLE-001: A table

`{ kind: 'table', id, columns, rows, style?, align?, indent? }`: `columns` the columns' widths
(points); `rows` `[{ id, header?, height?, cells }]`, `header` a row repeated at the top of each
page; `cells` `[{ id, paragraphs, span?, rowSpan?, shading?, borders?, vAlign? }]`, `span` the
columns it covers (1 when left out), `rowSpan` the rows (a cell covered by one above is left out
of its row). `style` one of `'Table Grid'`, `'Plain Table 1'`, `'Grid Table 1 Light'`,
`'Grid Table 4 - Accent 1'`, `'List Table 3 - Accent 1'` (Word's, with their looks, given by
`Workbook.docTableStyles()`), `'Table Grid'` when left out.

### DOCS-TABLE-002: Changing a table

- `insertTable { sheet, after, table }` puts a table after the block `after` (or first) in the
  body. A table is not put in a cell, a header, a footer or a note.
- `insertTableRows { sheet, table, at, rows }` and `removeTableRows { sheet, table, rows }`;
  `insertTableColumns { sheet, table, at, widths, cells }` (`cells` the new cells, a row at a
  time) and `removeTableColumns { sheet, table, at, count }`.
- `mergeTableCells { sheet, table, from, to }` (two cells' IDs, corners of a rectangle) makes
  one cell of them, its paragraphs theirs in order; `splitTableCell { sheet, cell, ids }` undoes a
  span.
- `setTable { sheet, table, settings }` (`columns`, `style`, `align`, `indent`) and
  `setTableCell { sheet, cell, settings }` (`shading`, `borders`, `vAlign`), each a value or
  `null`.
- A table keeps at least one row and one column: taking out the last is taking out the table
  (`removeParagraphs`).

## The table of contents

### DOCS-TOC-001: A table of contents

`{ kind: 'toc', id, levels }` (1 to 9, 3 by default) lists the document's headings to that
level, in order. `insertParagraphs` puts one in (as a block of the body); `setToc { sheet, toc,
levels }` changes it. `Workbook.doc()` gives its `entries`: `[{ paragraph, level, text }]`.

## Undo, merging and the file

### DOCS-BLOCK-004: Undo

Every operation here gives back the operations that reverse it, exactly, as DOCS-MODEL-006.

### DOCS-BLOCK-005: Changes made at the same time

As DOCS-MODEL-007: text typed in a cell, a header or a note by two at once keeps both; an edit in
a row, column, cell, table or note another took out is dropped; rows and columns put in at the
same time both go in, the one placed first before the other at one place; a cell merged while
another typed in it keeps the typing; two setting changes on one thing, the later placed wins on
the settings both set.

### DOCS-BLOCK-006: The file

A workbook with a document is written at version 21: blocks, header, footer, notes, tables,
objects, the page's new settings. Version 20 still opens (DOCS-BLOCK-001).

### DOCS-TABLE-003: A live range

`{ kind: 'sheetTable', id, ref, formatting, style? }` names a rectangle on a workbook sheet
(`Data!A1:D12`). Insert it as a body block with `insertParagraphs`. `setSheetTable` sets the
given `ref`, `formatting` or table `style` on the block named by `table`. A malformed range is
refused. The reference follows sheet renames and rows or columns inserted or removed.
The engine's range-read limit applies (100,000 cells). A larger range is refused on insertion
or when setting the source. A range that grows beyond that limit or loses all its cells shows `#REF!`.

`Workbook.docSheetTable(sheet, id)` gives a DocTable of the currently displayed values. With
formatting, it carries the sheet's bold, italic, colours, fill, alignment, borders and relative
column widths. Otherwise its columns divide the text width equally and its table style applies.
`convertSheetTable { sheet, block }` replaces the live block with this ordinary table at the
same ID. Undo restores its link. A file containing a live table uses version 24.
