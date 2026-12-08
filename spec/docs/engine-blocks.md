# Documents: blocks, other parts and objects (the engine)

Document bodies, margin text, note bodies and inline objects extend the paragraph model in `engine.md`.

## The document

### DOCS-BLOCK-001: Blocks

`document.view()` gives `{ page, blocks, header, footer, notes }`. `blocks` replaces
`paragraphs`: each block is a paragraph (as DOCS-MODEL-002, with `kind: 'paragraph'`), a table
(DOCS-TABLE-001) or a table of contents (DOCS-TOC-001). `header` and `footer` are lists of
paragraphs, empty when the document has none. `notes` is a list of `{ id, kind, paragraphs }`,
`kind` `'foot'` or `'end'`.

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

`setDocPart { part, paragraphs }` makes the header or the footer these paragraphs. They are
shown on every page, at `page.headerDistance` from the top and `page.footerDistance` from the
bottom (36 points each by default). Their paragraphs have the styles `Header` and `Footer`
(Calibri 11, no space before or after, line 1).

## Objects in text

### DOCS-OBJECT-001: Objects

A run may be an object: its text exactly one U+FFFC, with `object` one of:

- `{ kind: 'picture', format, asset, width, height, alt? }`: `format` and `asset`, the SHA-256 of its bytes (CHANGE-ASSET-001), for the image, `width` and `height` in points.
- `{ kind: 'page' }` and `{ kind: 'pages' }`: the page it is on, the number of pages.
- `{ kind: 'note', note }`: a note's reference, `note` its ID.

An object's run is never joined to another. `insertText` puts one in with `text: '￼'` and
`marks.object`; U+FFFC without an object, or an object with other text, is refused. Marks apply
to objects as to text (a page number in bold).

### DOCS-OBJECT-002: Notes

`insertNote { paragraph, at, note: { id, kind, paragraphs } }` puts a note's reference
at `at` and its paragraphs in `notes`. Taking out the reference (by `deleteText`, a paragraph
taken out, `setDoc`) takes out its note; undo puts back both. A note's number is its place among
the document's references of its kind, in order (`1`, `2`, … for footnotes; `i`, `ii`, … for
endnotes); `document.view()` gives each note its `label`.

### DOCS-OBJECT-003: Links

The mark `link` is a URL (`https:`, `http:`, `mailto:`, or `#` and a paragraph's ID for a place
in the document); others are refused. A link is shown in the style `Hyperlink` (`#0563C1`,
underlined) unless its marks say otherwise.

## Paragraphs and the page

### DOCS-PAGE-101: Page breaks

A paragraph's setting `pageBreakBefore: true` starts it on a new page.

### DOCS-PAGE-102: Page setup

`setDocPage { width?, height?, margins?, color?, border?, headerDistance?, footerDistance? }`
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

## Tables

### DOCS-TABLE-001: A table

`{ kind: 'table', id, columns, rows, style?, align?, indent? }`: `columns` the columns' widths
(points); `rows` `[{ id, header?, height?, cells }]`, `header` a row repeated at the top of each
page; `cells` `[{ id, paragraphs, span?, rowSpan?, shading?, borders?, vAlign? }]`, `span` the
columns it covers (1 when left out), `rowSpan` the rows (a cell covered by one above is left out
of its row). The gallery styles are returned by `document.docTableStyles()`. An omitted style
uses Table Grid. A cell’s optional `tablesBefore` maps a paragraph ID to the nested tables
immediately preceding it. Tables and paragraphs at every depth have document-wide IDs.
An imported Word style can carry its source definition and its conditional cell formatting.
The optional `look` field uses the Word table look flags. Table dimensions and margins use points.

### DOCS-TABLE-002: Changing a table

- `insertTable { after, table }` puts a table after the block `after` (or first) in the
  body. Cell insertion puts the new table before the following cell paragraph.
- `insertTableRows { table, at, rows }` and `removeTableRows { table, rows }`;
  `insertTableColumns { table, at, widths, cells }` (`cells` the new cells, a row at a
  time) and `removeTableColumns { table, at, count }`.
- `mergeTableCells { table, from, to }` (two cells' IDs, corners of a rectangle) makes
  one cell of them, its paragraphs theirs in order; `splitTableCell { cell, ids }` undoes a
  span.
- `setTable { table, settings }` (`columns`, `style`, `align`, `indent`) and
  `setTableCell { cell, settings }` (`shading`, `borders`, `vAlign`), each a value or
  `null`.
- A table keeps at least one row and one column: taking out the last is taking out the table
  (`removeParagraphs`).

## The table of contents

### DOCS-TOC-001: A table of contents

`{ kind: 'toc', id, levels }` (1 to 9, 3 by default) lists the document's headings to that
level, in order. `insertParagraphs` puts one in (as a block of the body); `setToc { toc,
levels }` changes it. `document.view()` gives its `entries`: `[{ paragraph, level, text }]`.

## Undo and the file

### DOCS-BLOCK-004: Undo

Every operation here gives back the operations that reverse it, exactly, as DOCS-MODEL-006.

### DOCS-BLOCK-006: The file

Version 1 preserves body blocks, margin text, notes, inline objects, table structure and page settings.
