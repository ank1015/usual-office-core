# Documents: as Word files

A document saved as a Word file (`.docx`, Office Open XML), and a `.docx` opened as a document.
Phase 4 of `docs/plans/docs.md`; decision 0020 ("each other kind is exported by itself: a
document as .docx"). The document model is in `spec/docs/engine.md` and `spec/docs/engine-blocks.md`.
A `.docx` written here opens in Word, Google Docs and LibreOffice looking as it does in the app.
One written by them opens here with what a document can hold.

## Saving a document as a .docx

### DOCS-FILE-001: The file

`Workbook.docx(sheetId)` gives a document's Word file, as bytes (a `Uint8Array`): a zip, its
parts stored, of the parts Word writes for a document:

| Part                           | What it holds                                                  |
| ------------------------------ | -------------------------------------------------------------- |
| `[Content_Types].xml`          | each part's content type                                       |
| `_rels/.rels`                  | where the document and its properties are                      |
| `docProps/core.xml`            | its title: the tab's name                                      |
| `docProps/app.xml`             | the app that wrote it, "Usual Office"                          |
| `word/document.xml`            | its paragraphs and its page                                    |
| `word/styles.xml`              | its styles (DOCS-FILE-002)                                     |
| `word/numbering.xml`           | its lists (DOCS-FILE-004), when it has a list paragraph        |
| `word/settings.xml`            | Word 2013's layout (`compatibilityMode` 15), tab stops of 0.5" |
| `word/fontTable.xml`           | every font it uses                                             |
| `word/_rels/document.xml.rels` | where its styles, numbering, settings and fonts are            |

The same document always gives the same bytes: every part has one time (1980-01-01 00:00), and
nothing in it is of the time it was written. Refused with `unknown_sheet` for no tab of the ID,
`not_a_doc` for a tab that is not a document.

### DOCS-FILE-002: Its styles

`styles.xml` has each of the document's styles (DOCS-MODEL-003) as Word's built-in one, by
Word's ID and name: `Normal`, `NoSpacing` ("No Spacing"), `Heading1` … `Heading6`
("heading 1" …), `Title`, `Subtitle`, `Quote`; each based on Normal, with its next style, and
with every part of its look given (font on every script, size, colour, bold, italic, letter
spacing, alignment, indents, space before and after, line spacing), headings with their outline
level. Its defaults are Normal's: Calibri 11, 8 points after, 1.08 lines. A paragraph names its
style by its ID (Normal, Word's default, by none).

### DOCS-FILE-003: Its paragraphs and page

In Word's units: lengths in twentieths of a point (twips), sizes in half-points, line spacing in
240ths of a line; a value between two is written as the nearest.

| The document's                       | In the .docx                                                                                  |
| ------------------------------------ | --------------------------------------------------------------------------------------------- |
| `bold`, `italic`, `strike`           | `w:b`, `w:i`, `w:strike` (`w:val="0"` for `false`)                                            |
| `underline`                          | `w:u` `single` (`none` for `false`)                                                           |
| `script`                             | `w:vertAlign` `subscript` or `superscript`                                                    |
| `font`                               | `w:rFonts`, on every script                                                                   |
| `size`                               | `w:sz` and `w:szCs`, in half-points                                                           |
| `color`                              | `w:color`                                                                                     |
| `highlight`                          | `w:highlight`, when it is one of Word's 16 colours; else `w:shd` with that colour as its fill |
| `align`                              | `w:jc`: `left`, `center`, `right`, `both`                                                     |
| `indentLeft`, `indentRight`          | `w:ind` `w:left`, `w:right`                                                                   |
| `indentFirst`                        | `w:ind` `w:firstLine`, or `w:hanging` when below 0                                            |
| `spaceBefore`, `spaceAfter`          | `w:spacing` `w:before`, `w:after`                                                             |
| `lineSpacing`                        | `w:spacing` `w:line` in 240ths, `w:lineRule="auto"`                                           |
| the page's width, height and margins | the section's `w:pgSz` (`landscape` when wider than tall) and `w:pgMar`                       |

Text is written as XML text, escaped; what XML cannot hold (control characters) is left out.
Word's highlight colours are yellow `#FFFF00`, green `#00FF00`, cyan `#00FFFF`, magenta
`#FF00FF`, blue `#0000FF`, red `#FF0000`, darkBlue `#000080`, darkCyan `#008080`, darkGreen
`#008000`, darkMagenta `#800080`, darkRed `#800000`, darkYellow `#808000`, darkGray `#808080`,
lightGray `#C0C0C0`, black `#000000` and white `#FFFFFF`; shading of any other colour is shown
by Word, Google Docs and LibreOffice behind the text as a highlight is.

### DOCS-FILE-004: Its lists

Each list paragraph is in one of Word's lists (`w:numPr`, a `w:num` with its own
`w:abstractNum` in `numbering.xml`), whose levels show what the document's do: a bullet (its
character), or a number in a format (`decimal`, `lowerLetter`, `upperLetter`, `lowerRoman`,
`upperRoman`, written `%1.`, `%1)` or `(%1)`), each level indented `36 × (level + 1)` points, its
first line hanging 18 (DOCS-MODEL-003). Word shows each list paragraph with the label the
document gives it (DOCS-MODEL-002): where Word would count on and the document starts again (after
a paragraph in no list), or a paragraph's bullet or format is not its list's at its level, it is
in another list, whose level starts at its number.

## Opening a .docx

### DOCS-FILE-005: Reading it

`docFromDocx(bytes)` reads a Word file into `{ doc, comments, leftOut }`: `doc` is a document's content,
`{ page, blocks, header, footer, notes }`, as `Workbook.doc` gives it. Its paragraphs have IDs
`p1`, `p2`, … in order, each as `setDoc` and `insertParagraphs` take them; `leftOut` counts what it had that a document
does not (DOCS-FILE-008). `comments` holds its document threads.
`Workbook.fromDoc(id, name, doc, comments?)` makes a new workbook whose one tab is that document,
of that ID and name, on its page.

A file that is not a Word file this reads is refused with `invalid_docx`, saying why: not a zip,
a part damaged (its CRC not what the zip says), encrypted, or with no document part. The
document part is where the package's relationships say (`word/document.xml` when they say
none); its parts may be stored or deflated. Files in the Strict form of Office Open XML are read
as the others are.

### DOCS-FILE-006: What is read

- **Paragraphs**, in the order they come, wherever they are: the body's; each table cell's, row
  by row; a text box's, after the paragraph it is in; and those in content controls.
- **Text**: a field's shown text, except the fields in DOCS-FILE-016 and 019. A tab or a line
  break becomes a space. Tracked insertions and deletions keep their marks (DOCS-FILE-023), hidden text is omitted,
  and a symbol (`w:sym`) kept as its character.
- **Styles**: a paragraph's style is the document's of the same name or ID (Word's names, any
  case: `heading 1` is Heading 1; "List Paragraph" is Normal); a style that is none of them is
  the nearest it is based on that is one, else Normal. Then, so that it looks as it did, the
  paragraph and its text set, as their own, each part of the look where the file's style differs
  from the document's: font, size, colour, bold, italic, underline, strikethrough, alignment,
  indents, space before and after, line spacing. The file's style is what it sets, with what it
  is based on and the file's defaults (and the theme's fonts), else Word's own: Times New Roman
  10, black, single lines, no space.
- **Marks and settings**: a run's own formatting and its character style's, and a paragraph's
  own settings, as DOCS-FILE-003 maps them, back. `w:dstrike` is `strike`; any underline but
  `none` is `underline`; shading of a colour on text without a highlight is its `highlight`;
  `auto` colour is `#000000`. Spacing that is not a multiple of a line (exact, at least) is not
  read. A length is read as the shortest decimal written back the same (259 240ths is 1.08).
- **No space between paragraphs of a style that has none between its own** (Word's
  `w:contextualSpacing`, as List Paragraph's): the paragraph's space after is 0 where the next
  is of its style, and its space before 0 where the one before is.

### DOCS-FILE-007: Its lists and page

- A paragraph in a list (its own `w:numPr`, or its style's; `numId` 0 is none) is a list
  paragraph at its level (0 to 8): a bullet where its level's format is `bullet` or `none`, else
  numbered
  in the nearest of the document's formats (`decimal` and the rest are `1.`, `1)` or `(1)`;
  `lowerLetter` `a.`, `a)` or `(a)`; `upperLetter` `A.` or `A)`; `lowerRoman` `i.` or `i)`;
  `upperRoman` `I.` or `I)`). Its bullet is its level's character, Word's in its symbol fonts as
  the character it shows: Symbol's U+F0B7 `•`, Courier New's `o` `○`, Wingdings' U+F0A7 `▪`,
  U+F0D8 `➢` and U+F0FC `✓`, and one not known `•`. A bullet or format that is its level's own
  (DOCS-MODEL-002) is left out. Its number is counted again by the document's rule.
- A list paragraph's indents are its own, else its level's in the file where they are not the
  document's for its level (36 points a level, hanging 18).
- The page is the last section's size and margins; Letter with 1 inch margins when it has none
  or they are not a page.

### DOCS-FILE-008: What is left out, counted

`leftOut` counts each unsupported item once (DOCS-FILE-020). Its counts are `pictures`
(unsupported pictures, shapes and charts), `tables` (flattened), `textBoxes` (text kept),
`equations`, `notes` (unresolved references), `comments` (unusable comments or references), `headersAndFooters` (unused or
unresolved references), `links` (unsupported links, text kept), `trackedChanges` (unsupported revisions read as accepted), `breaks` (run-level page breaks, section breaks), and `styles`
(paragraphs of an unknown style, DOCS-FILE-006).

### DOCS-FILE-009: The same, there and back

A document written as a .docx and read again keeps its blocks and parts, with the IDs assigned
on import, every run, mark, setting, style and list, every label, and its page. Cell values
come back as their shown text (DOCS-FILE-016). Values between Word's units come back as the nearest (DOCS-FILE-003).

## In the app

### DOCS-FILE-010: Downloading a document

While a document's tab is open, File › Export has "Download as Word Document (.docx)", after the
workbook's own: it saves the document as `<tab name>.docx` (what a file system refuses in a
name is `_`), as the browser saves a download, saying "Downloading <tab name>.docx…".

### DOCS-FILE-011: Opening a .docx

A `.docx` uploaded to the workspace, dropped on it, or opened with File › Open › "Open from this
device…" becomes a workbook, named as the file without `.docx`, whose one tab is the document it
holds, named the same (what a tab's name cannot have, `[ ] : * ? / \`, is a space, and it is cut
to 31 characters). It opens, and is edited, as any workbook. Where something was left out, the
app says what, after "Uploaded <name>" in the workspace, or as a note when it opens: "Left out:
2 pictures, 1 comment." and "Kept as text: 1 table." for what kept only its text. A `.docx` the
app cannot read is added as it is, as a file that cannot be opened (WORKSPACE-FILES-006): not
lost.

## Blocks, objects and the other parts of a document

### DOCS-FILE-012: Tables

A body table stays a table, in place. Its grid and cell widths are in twips (`w:tblGrid`,
`w:gridCol`, `w:tcW`). Its alignment, indent, row heights and repeated header rows (`w:tblHeader`)
are kept. A cell spanning columns has `w:gridSpan`; one spanning rows has `w:vMerge` restarted
then continued across the same columns. Cells keep their paragraphs, shading, borders and
vertical alignment. The five built-in table styles of DOCS-TABLE-001 are Word table styles by name.

### DOCS-FILE-013: Pictures

An inline picture is a `w:drawing` with its size in EMUs (12,700 per point) and its alternative
text in `wp:docPr`'s `descr`. Its bytes are in `word/media/`, of their image content type, linked
from the part containing the drawing. Reading it restores its format, bytes, size and alt text.

### DOCS-FILE-014: Links

Linked runs are in a `w:hyperlink` with their marks. A web or mail address is an external
relationship of the part containing the link; a place in the document is a bookmark and anchor.
Reading restores the link, with an anchor naming the imported paragraph.

### DOCS-FILE-015: Headers and footers

A header or footer has its own part (`word/header1.xml`, `word/footer1.xml`) and a default
`w:headerReference` or `w:footerReference` in the section. Reading follows the last section's
default references. Paragraphs there keep their formatting, lists, links and objects as in the body.

### DOCS-FILE-016: Page numbers and cell values

Page and pages objects are Word fields `PAGE` and `NUMPAGES`. A simple or complex field of
either kind reads as one marked object. A cell object is written as the cell's current display
text and reads as ordinary formatted text. A reference to a missing sheet shows `#REF!`.

### DOCS-FILE-017: Footnotes and endnotes

A note reference names a note in `word/footnotes.xml` or `word/endnotes.xml` by its Word ID.
Reading joins each reference to its note's paragraphs; separator entries are omitted. Footnotes
are numbered in decimal, endnotes in lower-case Roman, in reference order as DOCS-OBJECT-002.
Other Word numbering formats take these formats on import. Saving a reference with no note
is refused with `invalid_doc`.

### DOCS-FILE-018: Page setup and page breaks

A paragraph's page break is `w:pageBreakBefore`. The last section's `w:pgSz` and `w:pgMar` keep
the page size, orientation, margins and header and footer distances. A page border is four equal
edges in `w:pgBorders`, measured from the page, its width in eighths of a point and offset in
points, limited to 0.25–12 points wide and 0–31 points from the edge. Page colour is
`w:background` on the document, with `w:displayBackgroundShape` in settings.

### DOCS-FILE-019: Table of contents

A table of contents is a Word field (`TOC \o "1-3"` for three levels), with the headings it
lists as its cached text. Reading the field restores one toc block at that position with its
level limit. Its entries are derived from the headings, including after an edit.

### DOCS-FILE-020: What is kept and what is counted

DOCS-FILE-005 to 009 now read blocks, header, footer and notes as DOCS-BLOCK-001. IDs are
assigned on import and references follow the new IDs. Supported tables, pictures, links,
notes, headers, footers and paragraph page breaks do not count in `leftOut`. A table where only
paragraphs fit, or whose rows do not fit its grid, keeps its cell text and counts once. Floating or unsupported
drawings, unresolved note references, unsupported links (text kept), and unused first-page, even-page or section
headers and footers count in their existing categories. Other omissions count as DOCS-FILE-008.

## Review

### DOCS-FILE-021: Comment ranges and messages

A thread's first message is a Word comment in `word/comments.xml`, with its author, date and
text. Its `w:commentRangeStart`, `w:commentRangeEnd` and `w:commentReference` share its Word ID.
Reading restores both ends in UTF-16 offsets, including across paragraphs. A reference alone
is a point. A thread on deleted text keeps its collapsed anchor on a round trip. Word itself
ignores comment anchors in headers, footers and notes; importing here keeps them. A range
crossing stories is a point at its start in Word and regains its other end on import.

### DOCS-FILE-022: Replies and resolved threads

Each reply is another Word comment. In `word/commentsExtended.xml`, `w15:paraIdParent` names
the last paragraph of its parent comment and `w15:done` marks a resolved thread. Reading follows
the document's relationships to both parts and keeps the messages in order, with their authors,
dates and text. Missing authors read as “Unknown” and missing dates as zero milliseconds since 1970. An unresolved reference or unusable message counts once in `leftOut.comments`.

### DOCS-FILE-023: Tracked text

Inserted and deleted runs are `w:ins` and `w:del`, each with a numeric `w:id`, `w:author` and
`w:date`. Deleted text is `w:delText`. Both are read as editable suggestions with their marks
and objects, with the author and time read as for a comment. A suggestion spanning several runs or breaks stays one suggestion on a round trip.

### DOCS-FILE-024: Tracked paragraph breaks

An inserted or joined break is `w:ins` or `w:del` in the preceding paragraph mark's
`w:pPr/w:rPr`. Reading attaches the insertion to the paragraph begun by the break and the join
to the one before it. Supported comments and revisions do not count as left out.

### DOCS-FILE-025: Text columns and column breaks

The last section’s `w:cols` keeps the count, spacing, equal or individual column widths
(`w:col`) and separator. For unequal columns, each column’s following space is kept. Widths and spacing are in twips. A paragraph’s column break
writes a leading `w:br w:type="column"`. A break within imported text starts a new
paragraph with the same formatting in the next column.

### DOCS-FILE-026: Tables from sheets

A live sheet table writes as an ordinary Word table of the cells and formatting it currently
shows (DOCS-TABLE-003). It reads back as an editable document table.
