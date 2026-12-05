# 0030: A document's blocks, its other parts, and objects in its text

Phase 3 of documents (`docs/plans/docs.md`): tables, pictures, links, page breaks, headers and
footers, page numbers, values from sheets, page setup, a table of contents, footnotes and
endnotes. It builds on decision 0029; what is decided there stays.

**Decided.**

- **A document is blocks.** Its body is a list of blocks, each with its ID: a paragraph (as
  0029), a table, or a table of contents. `Workbook.doc()` gives `blocks` in place of
  `paragraphs`; a file of version 20 opens with its paragraphs as the blocks.
- **Paragraphs are found anywhere by their ID.** Besides the body, a document has a header and a
  footer, its footnotes and endnotes, and each table cell: each a list of paragraphs. Paragraph
  IDs are unique in the whole document, so every paragraph operation of 0029 (`insertText`,
  `splitParagraph`, `joinParagraphs`, `setParagraph`, …) works on a paragraph wherever it is, and
  merges there as it does in the body. `insertParagraphs` puts paragraphs after a block or
  paragraph in its own list. A cell, a header, a footer and a note keep at least one paragraph.
- **A table is rows of cells**, each cell its paragraphs; the table has its columns' widths, its
  style (Word's Table Grid and a few of its built-in looks), and each cell its shading, its
  borders and how many columns and rows it spans. It changes by operations of its own: put in,
  rows and columns put in and taken out, cells merged and split, its settings and a cell's set.
  They merge with each other and with edits in cells as cells' edits do (decision 0011).
- **Objects in text are characters.** A picture, a page number, the number of pages, a value
  from a sheet and a note's reference are each one character (U+FFFC) of a run of their own,
  carrying what it is: so offsets, selections, merging and undo treat them as text. A picture
  keeps its bytes as a sheet's picture does (base64, its format), with its width and height
  and its alternative text. A value from a sheet names a cell by its address (`Data!B2`) and
  shows it as the sheet shows it, as it is when the document is shown (decision 0026).
- **Links are a mark** on text (`link`), as bold is.
- **A page break is a paragraph's setting** (`pageBreakBefore`): it starts a new page, as Word's
  does.
- **The page is set by an operation** (`setDocPage`): size, margins, its colour and border,
  and how far the header and footer are from the edge. Orientation is a width larger than the
  height.
- **A table of contents is a block** that lists the headings it is set to (1 to 3 by default),
  as they are when it is shown, with the page each is on: it is never out of date, and saving
  as .docx writes it as Word's field with what it showed.
- **Notes**: a footnote's or endnote's reference is an object in the text, and its paragraphs
  belong to the document's notes. Taking out the reference takes out the note; undo puts back
  both. Notes are numbered by where their references are.

**Why.** Keeping paragraphs the one thing text lives in, wherever they are, keeps every edit,
merge, undo, presence and comment of 0029 working in tables, headers and notes without a second
set. Objects as characters keep their places in text exact, and let a picture or a page number
be typed around, deleted and undone as text is, which is how Word treats inline pictures too.
A table of contents made when it is shown cannot go stale, and needs no update button.

**Not chosen.**

- Places counted from the table (row and column) for text in cells: rows and columns inserted
  at the same time would move them; paragraph IDs do not move.
- A nested table in a cell: Word allows it; we keep cells to paragraphs until people ask.
- Pictures floating over text (wrapping, positions): inline pictures first, as most documents
  have; floating comes with demand.
- Columns of text on a page: the editor's text is the browser's, one column; left for later.
- A table of contents written as paragraphs and updated: it goes stale, and two people updating
  it at once would merge two copies.
- Links as objects: they are text with a mark, edited as text.

**What it means.** The engine's document becomes blocks with other parts, at file version 21,
with the new operations, reverses and transforms; the editor draws blocks, tables, headers,
footers, notes and objects; the scripts' API and .docx follow.
