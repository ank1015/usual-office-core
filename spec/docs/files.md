# Documents: as Word files

A document saved as a Word file (`.docx`, Office Open XML), and a `.docx` opened as a document.
The document model is in `spec/docs/engine.md` and `spec/docs/engine-blocks.md`.
A `.docx` written here opens in Word, Google Docs and LibreOffice looking as it does in the app.
One written by them opens here with what a document can hold.

## Saving a document as a .docx

### DOCS-FILE-001: The file

`document.docx(title)` gives a document's Word file, as bytes (a `Uint8Array`): a zip, its
parts stored, of the parts Word writes for a document:

| Part                           | What it holds                                                  |
| ------------------------------ | -------------------------------------------------------------- |
| `[Content_Types].xml`          | each part's content type                                       |
| `_rels/.rels`                  | where the document and its properties are                      |
| `docProps/core.xml`            | its title: the document title                                  |
| `docProps/app.xml`             | the app that wrote it, "Usual Office"                          |
| `word/document.xml`            | its paragraphs and its page                                    |
| `word/styles.xml`              | its styles (DOCS-FILE-002)                                     |
| `word/numbering.xml`           | its lists (DOCS-FILE-004), when it has a list paragraph        |
| `word/settings.xml`            | Word 2013's layout (`compatibilityMode` 15), tab stops of 0.5" |
| `word/fontTable.xml`           | every font it uses                                             |
| `word/_rels/document.xml.rels` | where its styles, numbering, settings and fonts are            |

A document with a custom default tab interval writes that interval to Word settings.

The same document always gives the same bytes: every part has one time (1980-01-01 00:00), and
nothing in it is of the time it was written.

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
`{ page, blocks, header, footer, notes }`, as `document.view()` gives it. Its paragraphs have IDs
`p1`, `p2`, … in order, each as `setDoc` and `insertParagraphs` take them; `leftOut` counts what it had that a document
does not (DOCS-FILE-008). `comments` holds its document threads.
`Document.fromDoc(doc, comments?)` opens the decoded document and its threads.

A file that is not a Word file this reads is refused with `invalid_docx`, saying why: not a zip,
a part damaged (its CRC not what the zip says), encrypted, or with no document part. The
document part is where the package's relationships say (`word/document.xml` when they say
none); its parts may be stored or deflated. Files in the Strict form of Office Open XML are read
as the others are.

### DOCS-FILE-006: What is read

- **Paragraphs**, in the order they come, wherever they are: the body's; each table cell's, row
  by row, and those in content controls. A supported text box keeps its own paragraphs (DOCS-PIC-108).
- **Text**: a field's shown text, except the fields in DOCS-FILE-016 and 019. A manual line break stays inside the paragraph. Tabs keep their alignment stops in body text, headers and footers. Tracked insertions and deletions keep their marks (DOCS-FILE-023), hidden text is omitted,
  and a symbol (`w:sym`) kept as its character.
- **Styles**: keep paragraph and character definitions by ID, with their names, parents, following and linked styles, paragraph settings and character properties. Resolve the chain and document defaults for display. Paragraphs and runs retain a reference to their style plus their explicit overrides. Export writes definitions and references back.
- **Marks and settings**: a run's own formatting and its character style's, and a paragraph's
  own settings, as DOCS-FILE-003 maps them, back. `w:dstrike` is `strike`; any underline but
  `none` is `underline`; shading of a colour on text without a highlight is its `highlight`;
  `auto` colour is `#000000`. Exact and minimum line heights use points. A length is read as the shortest decimal written back the same (259 240ths is 1.08).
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
  (DOCS-MODEL-002) is left out. Each numbered instance uses its own counters, start overrides and level templates (DOCS-PARA-103).
- A list paragraph's indents are its own, else its level's in the file where they are not the
  document's for its level (36 points a level, hanging 18).
- Each section keeps its size and margins; Letter with 1 inch margins when it has none
  or they are not a page.

### DOCS-FILE-008: What is left out, counted

`leftOut` counts each unsupported item once (DOCS-FILE-020). Its counts are `pictures`
(unsupported pictures, shapes and charts), `tables` (flattened), `textBoxes` (text kept),
`notes` (unresolved references), `comments` (unusable comments or references), `headersAndFooters` (unused or
unresolved references), `links` (unsupported links, text kept), `trackedChanges` (unsupported revisions read as accepted), `breaks` (unsupported break kinds), and `styles`
(paragraphs of an unknown style, DOCS-FILE-006).

### DOCS-FILE-009: The same, there and back

A document written as a .docx and read again keeps its blocks and parts, with the IDs assigned
on import, every run, mark, setting, style and list, every label, and its page. Values between Word's units come back as the nearest (DOCS-FILE-003).

## In the app

### DOCS-FILE-010: Downloading a document

Home offers Download (each of the workbook's documents, DOCS-BOOK-007). File > Export offers Download as Word Document (.docx) for the document showing. Both save a document under its own name with filesystem-unsafe characters replaced by underscores.

### DOCS-FILE-011: Opening a .docx

Home offers Import. A supported Word file opens as a new workbook holding one document, both named after the file without its extension; Add Document › "Upload From Device…" adds one to the workbook showing (DOCS-BOOK-006). The app reports what was left out and what was retained as text. An invalid file produces an error.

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
DOCS-PIC-108 covers floating drawings, shapes, first-page cover artwork and text boxes.

### DOCS-FILE-014: Links

Linked runs are in a `w:hyperlink` with their marks. A web or mail address is an external
relationship of the part containing the link; a place in the document is a bookmark and anchor.
Reading restores the link to its bookmark ID or automatic paragraph anchor (DOCS-REF-003).

### DOCS-FILE-015: Headers and footers

A header or footer has its own part (`word/header1.xml`, `word/footer1.xml`) and a default
`w:headerReference` or `w:footerReference` in the section. Reading follows each section’s default, first and even references. Missing references inherit the preceding story of that kind. Paragraphs there keep their formatting, lists, links and objects as in the body.

### DOCS-FILE-016: Page numbers

Page, pages and sectionPages objects are Word fields `PAGE`, `NUMPAGES` and `SECTIONPAGES`. A simple or complex field of each kind reads as one marked object.

### DOCS-FILE-017: Footnotes and endnotes

A note reference names a note in `word/footnotes.xml` or `word/endnotes.xml` by its Word ID.
Reading joins each reference to its note's paragraphs; separator entries are omitted. Footnotes
are numbered in decimal, endnotes in lower-case Roman, in reference order as DOCS-OBJECT-002.
Other Word numbering formats take these formats on import. Saving a reference with no note
is refused with `invalid_doc`.

### DOCS-FILE-018: Page setup and page breaks

A paragraph's page break is `w:pageBreakBefore`. Each section's `w:pgSz` and `w:pgMar` keep
the page size, orientation, margins and header and footer distances. A page border is four equal
edges in `w:pgBorders`, measured from the page, its width in eighths of a point and offset in
points, limited to 0.25–12 points wide and 0–31 points from the edge. Page colour is
`w:background` on the document, with `w:displayBackgroundShape` in settings.

### DOCS-FILE-019: Table of contents

A table of contents is a Word field (`TOC \o "1-3"` for three levels), with the headings it
lists as its cached text. Reading the field restores one toc block at that position with its
level range. A Word Table of Contents content control also creates one block. Entries follow heading
levels and explicit style mappings. Rows use their TOC level styles. The field controls links,
page number visibility and alignment, separators and tab leaders. Export links each matched entry
to its heading bookmark. An empty field followed by authored contents rows retains those rows
and their page numbers through export and reopening. Update Table rebuilds entries from current
headings and layout using the saved settings. Caption indexes
for figures and tables keep their cached entries so importing a template preserves their extent.

### DOCS-FILE-020: What is kept and what is counted

DOCS-FILE-005 to 009 now read blocks, header, footer and notes as DOCS-BLOCK-001. IDs are
assigned on import and references follow the new IDs. Supported tables, pictures, links,
notes, headers, footers and paragraph page breaks do not count in `leftOut`. A table where only
paragraphs fit, or whose rows do not fit its grid, keeps its cell text and counts once. Floating or unsupported
drawings, unresolved note references, unsupported links (text kept), and unresolved header or footer references
count in their existing categories. Other omissions count as DOCS-FILE-008.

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

### DOCS-FILE-029: Import information

Show the import report above the opened document until dismissed. Dismissal applies to that local file.

### DOCS-FILE-030: Named style properties

When Word gives a supported property more detail than the editor exposes, retain that detail on
export while the property is unchanged. For example, editing a style’s font size preserves the
colour and pattern of its underline. Changing the underline itself writes the new choice. List styles retain the original level
pattern, symbol font and Word numbering format, including levels with no visible number.

### DOCS-FILE-026: Local file commands

File opens a menu as Word's on the web: at its top, a band saying whether the file is saved to
this device, then New, Open, Create a Copy, Export, Print, Rename, Delete, Info and Options, each
with its icon. New › Blank document makes and opens a new document. Open lists the other documents
in this browser, most recently opened first (up to ten), then "View all files" (home) and "Open
files from this device" (a Word file, imported as Import does). Create a Copy makes "Copy of" the
document in this browser and opens it, or downloads a Word copy. Export downloads a Word document,
a PDF (through the print view), Markdown (headings, lists, bold, italic, strikethrough, links and
tables) or plain text (a line a paragraph, cells apart by tabs); deleted suggestions are left out.
Info shows the name, location ("This device"), size and when it was created and modified, then
Edit Links to Files and Open file location.

File › Rename selects the current title. File › Delete asks for confirmation in the app, then
removes the local document and returns home. Share and Move are absent for local documents.

### DOCS-FILE-027: Import progress

Home shows the current import stage while Word content is being read. Word decoding and native
snapshot creation run in a worker, leaving the page responsive. Errors leave the workspace usable.

### DOCS-FILE-028: Office Math and embedded documents

Inline and display Office Math retain their OMML through native save and Word export. The editor
renders the structure as MathML. Embedded OLE objects and alternative-format chunks occupy a
position in the document and show a name with a preview or file icon. Export retains their parts.
