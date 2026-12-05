# Agents: documents

How an agent's script reads and writes a document (decision 0029, phase 2 of
`docs/plans/docs.md`), through the scripts' API (`packages/sdk/api.d.ts`: `Doc`, `Paragraph`,
`TextRange`), and what people see of it. Phase 3 adds blocks, page setup and objects (decision 0030). A place in a document is a paragraph's ID and an
offset in its text (UTF-16, as JavaScript counts), as the engine has it (`spec/docs/engine.md`).

## Documents in a workbook

### AGENTS-DOCS-001: Finding and adding one

`wb.docs` gives the workbook's documents; `wb.doc(nameOrId)` one, by its name in any case or its
ID; `wb.tab()` and `wb.tabs` give a document as a `Doc`. `wb.doc` of a sheet or page throws
(`"Data" is a sheet, not a document. workbook.sheet("Data") gives it.`), and `wb.sheet` and
`wb.page` of a document throw saying it is a document and that `workbook.doc(…)` gives it.
`wb.addDoc(name, { markdown?, at? })` adds one, last or at `at`: written from `markdown`
(AGENTS-DOCS-003), or one empty Normal paragraph.

### AGENTS-DOCS-002: Reading it

- `doc.paragraphs`, in order, and `doc.paragraph(idOrIndex)` (throws, saying how many there are,
  when there is none). A paragraph has its `id`, `index`, `text`, `style`, `list` (or null),
  `label` (what a list paragraph shows, or null), `runs` (its text in pieces by their marks, as
  the engine's), and `markdown` (it alone, as Markdown, a list item unindented with its
  number).
- A paragraph's `align`, `indentLeft`, `indentRight`, `indentFirst`, `spaceBefore`,
  `spaceAfter` and `lineSpacing` are as it shows them: what it sets, else its list's indents
  (DOCS-MODEL-003), else its style's.
- `doc.text`: its paragraphs' text joined by `\n`. `doc.markdown`: all of it as Markdown.
  `doc.styles`: the engine's styles with their looks (`Workbook.docStyles()`).
- A paragraph's handle names it by its ID: one taken out reads as not there any more, saying so.

### AGENTS-DOCS-003: Markdown

What Markdown makes, and how a document is read as it (each the other's inverse for what
Markdown can say):

- `#` to `######`: Heading 1 to 6. `> `: Quote (lines of one quote are one paragraph). `-`, `*`,
  `+`: a bullet; `1.` a number, `1)` a number in the format `1)`; an item indented under another
  is a level down (levels 0 to 8). Other lines: a Normal paragraph, the lines of one joined by a
  space (a paragraph has no line breaks), a hard line break too.
- `**bold**` (or `__bold__`), `*italic*` (or `_italic_`, not inside a word), `~~strike~~`,
  `<u>underline</u>`, `` `code` `` (the font Consolas). A line of only `---`, `***` or
  `___` is left out. A fenced code block is a
  No Spacing paragraph per line, in Consolas. `\` before punctuation is that character.
- Read as Markdown: Title, Subtitle and No Spacing paragraphs are plain paragraphs; empty
  paragraphs are left out; list items are on lines next to each other, numbered as the document
  numbers them, each level indented under its parent's text; text that Markdown would read
  otherwise is escaped; spaces at the ends of marked text are written outside the marks. Marks
  and settings Markdown has not (colour, size, alignment…) are not written. See AGENTS-DOCS-013
  and 014 for blocks and objects.

### AGENTS-DOCS-004: Writing it whole as Markdown

`doc.setMarkdown(md)` makes the document what `md` writes (one empty paragraph when it writes
none). A paragraph whose Markdown is the same as it was is left as it is: its ID, style and all
it sets. Between those, a paragraph is paired, in order, with an old one whose text shares at
least half of it (by words), and keeps that one's ID: its text is changed word by word, its
Markdown marks set, its list as written, and its style as written unless both are plain (Normal,
Title, Subtitle, No Spacing). The others are put in with new IDs, and the old ones left are taken
out. This is sent as those paragraph operations; when they do not make what was written, as
`setDoc` with the same IDs. The same Markdown changes nothing.

### AGENTS-DOCS-005: Adding paragraphs

- `doc.insertMarkdown(md, { after?, before? })` puts the blocks `md` writes after a
  paragraph (its handle, ID or index), before one, or at the end, and gives its body paragraphs.
- `doc.appendParagraph(text, { style? })` puts one at the end, Normal unless a style is given.
- `paragraph.insertParagraphAfter(text, { style? })` is Enter at its end, then typing: the new
  paragraph has its style (or the style's next: after a heading, Normal) and its list; with
  `style`, that style and nothing else.
- In a document of one empty paragraph (as made), `insertMarkdown` and `appendParagraph` put
  theirs in its place.

### AGENTS-DOCS-006: Editing a paragraph

- `setText(text)`: its text, as the edits word by word that make it; what is kept keeps its
  marks, and text typed over text taken out has that text's marks.
- `insertText(at, text, marks?)`, `appendText(text, marks?)`: with `marks` the text has those
  and no others; without, those of the text before it.
- `setStyle(name)` (any case; `paragraph.style = name` too), `setFormat({ align, indentLeft,
indentRight, indentFirst, spaceBefore, spaceAfter, lineSpacing, list })`, and
  `formatText(from, to, marks)`: each sets only what is given, `null` taking it out.
- `delete()` takes it out; the last paragraph left is emptied and made Normal instead.
- `range(from?, to?)` gives a text range of it (AGENTS-DOCS-007), from its start and to its end
  when not given.
- Refused, saying why: text with a line break or tab, an offset past the paragraph's end, a
  style or mark not there (naming those there; `strikethrough` is `strike`), and a member a
  handle has not (`Paragraph has no getText. Did you mean text (a property)?`).

### AGENTS-DOCS-007: Finding and replacing

- `doc.find(text, { matchCase?, wholeWord? })` gives text ranges where `text` is, in any case
  unless `matchCase`, only as a whole word with `wholeWord`; at most 1000. A text range has its
  `paragraph`, `from`, `to` and `text`, and `setFormat(marks)`, `replace(text)` (with the marks of
  what was there) and `delete()`. A range whose text is no longer where it was found is refused,
  saying to find it again.
- `doc.replace(text, replacement, { all?, matchCase?, wholeWord? })` replaces it, each
  replacement with the marks of what it replaces, and gives how many; when it is there more
  than once without `all`, it is refused, saying how many times.

### AGENTS-DOCS-008: Describing one

`doc.describe()`, and each document in `wb.describe()`: `{ name, kind: 'doc', hidden,
paragraphs, words, outline, first }`: its words counted as the status bar counts them, its
Title and headings (`{ index, style, text }`, the first 50), and its first five paragraphs with
text, as Markdown, each cut at 160 characters.

### AGENTS-DOCS-009: A page reads a document

A page's `workbook.doc(name)` reads a document: `text`, `markdown`, and `paragraphs` (each
`{ id, index, text, style, list, label, runs, markdown }`), each read a promise. A page changes
no document: any other member throws, saying what a page may read.

## People see it

### AGENTS-DOCS-010: Where the agent is

When a script's change to a document is placed, those with the file open see the agent there
(as decision 0018 shows it in a sheet): its presence names the document, its cells A1, and its
`text`, `{ anchor, focus }`: where its last operation on the document wrote (after text it typed,
where it took text out, around text it formatted, at the end of a paragraph it set or put in),
in the document as the change left it.

### AGENTS-DOCS-011: Through run

A script's changes to documents are sent with its others as the workbook's one change (AGENTS-RUN-004),
said in `run`'s `workbooks`; `workbooks.list` gives a document's tab as `{ name, kind: 'doc' }`.

### AGENTS-DOCS-012: Help

`help('docs')` is `packages/sdk/guides/docs.md`: how to write a document that looks finished,
with a worked example. `run`'s description lists documents' API in brief, and the server's
instructions name documents.

## Blocks, objects and pages

### AGENTS-DOCS-013: Tables, contents and page breaks in Markdown

- A pipe table with a delimiter row (`| --- | --- |`) is a table. Its first row is a header.
  Outer pipes are optional, pipes in cells are escaped as `\|`, and the delimiter's colons set
  the column's text alignment. Short rows have empty cells; extra cells are left out. Read with
  outer pipes and its first row as the header. A merged cell's text goes in its top-left cell;
  paragraphs in one cell are separated by `<br>`.
- A line of `[TOC]` is a live table of contents (levels 1 to 3 when added). A line of
  `\pagebreak` starts the next paragraph on a new page; if followed by a table, contents or the
  end, an empty paragraph carries the break. Both are read as those lines.
- `addDoc`, `setMarkdown` and `insertMarkdown` take these blocks. As in AGENTS-DOCS-004, a
  table or contents whose Markdown is unchanged in order keeps its ID and all its settings,
  including the table's style and widths. `doc.paragraphs` and `doc.text` still cover body
  paragraphs, in order. A Markdown rewrite leaves the page, header and footer in place.

### AGENTS-DOCS-014: Inline objects and links in Markdown

- `[text](url)` is linked text. The engine's link addresses apply (DOCS-OBJECT-003).
- `[^1]` with a definition line `[^1]: text` makes a footnote. Labels identify definitions
  on write; on read they are the engine's numbers. Labels starting with `end-` make endnotes
  (read as `[^end-i]`, for example). Definitions are read after the body, or in the part that
  refers to them. Extra paragraphs of a note are indented by four spaces on following lines.
  A reference without a definition is text.
- An existing picture reads as `![alt](picture:…)`, with a reference local to that document.
  Writing a read-back reference can keep that picture; other images are left out.
- A live cell reads in Markdown as its current formatted text (empty if the source cannot be
  read). A body page field reads as its page number or the page count, counting explicit page
  breaks from page 1. A script has no laid-out pages. Unchanged Markdown keeps the original
  fields. In paragraph text and ranges, an object still occupies one UTF-16 unit (U+FFFC).

### AGENTS-DOCS-015: Page setup, header and footer

- `doc.page` gives `{ size, orientation, margins, color, columns }`. Size is `'Letter'`, `'Legal'`,
  `'A4'` or custom `{ width, height }` in portrait order, in points. Orientation is
  `'portrait'` or `'landscape'`. Color is hex or null for white.
- `doc.setPage({ size?, orientation?, margins?, color?, columns? })` changes what is given; margins
  (top, right, bottom, left) may be set one at a time, in points. The engine's limits apply
  (DOCS-PAGE-102).
- `doc.page.columns` gives the column setup (DOCS-PAGE-103), one equal column with 36-point
  spacing by default. `doc.setPage({ columns })` changes it. A line of `\columnbreak` in body
  Markdown works as `\pagebreak` into the next column.
- `doc.header` and `doc.footer` read as Markdown. `doc.setHeader(md)` and `doc.setFooter(md)`
  write their paragraphs (plain ones use the Header or Footer style), or clear the part with
  empty Markdown. `{page}` and `{pages}` are live fields there; escape the opening brace for
  literal text. Tables, contents and page breaks belong in the body.

### AGENTS-DOCS-016: Editing a table

- `doc.tables` gives table handles in body order. A handle has its `id`, `rows` (cell text
  as a grid, paragraphs joined by newlines), `style` and `widths` (points).
- `doc.insertTable(rows, { after?, before?, header?, style?, widths? })` puts a rectangular
  grid of text in the body, placed like `insertMarkdown`, and gives its handle. The style
  defaults to Table Grid, widths divide the page's text width, and `header: true` repeats the
  first row. In a new blank document the table replaces the empty paragraph.
- `table.setCellText(row, column, text)` sets the cell's paragraphs (one per line); a covered
  position edits its merged cell. `insertRows`, `removeRows`, `insertColumns` and
  `removeColumns` take a zero-based index and an optional positive count (default one).
  Insertions add empty cells and an inserted column uses its neighbour's width. Removing the
  last row or column removes the table, leaving an empty Normal paragraph if the body is
  otherwise empty. A removed handle says it is no longer there.

### AGENTS-DOCS-017: Adding a link or live cell

- `paragraph.setLink(from, to, url)` sets the link over those offsets; `null` clears it.
- `paragraph.insertCellValue(at, address)` inserts a live value from one cell of a sheet in
  the same workbook, given by its sheet-qualified address (such as `'Data!B2'`).

## Review

### AGENTS-DOCS-018: Suggesting edits

`doc.suggesting` starts false for each document in a run. Setting it to true makes text
edits and paragraph breaks from the document's Markdown, paragraph, and replace methods
suggestions by the agent (DOCS-SUGGEST-007). Document edits in `workbook.ops` follow the
same setting. Formatting and page setup are applied as given. A write that would change
structures the engine cannot suggest, such as a table's grid, is refused as a whole.
Inserting before the first paragraph of a run of paragraphs splits it at its start. The
first half keeps the ID. Setting suggesting to false returns to editing. The setting is
shared by handles to that document.

### AGENTS-DOCS-019: Reading and deciding suggestions

`doc.text` and `doc.markdown` read as if all suggestions were accepted, in either mode.
Paragraph handles and their ranges use the stored text, including deletions. Find and replace
skip matches touching deleted text. `doc.suggestions` gives marked spans in document order,
each `{ id, kind, text, author, paragraph, from, to }`. Kind is `'insert'` or `'delete'`.
Offsets are UTF-16 in the stored paragraph, named by ID. A paragraph break has text `'\n'`
and equal offsets at the start of its new paragraph or the end of the joined paragraph.
One ID can mark several spans. `doc.acceptSuggestions(ids?)` and
`doc.rejectSuggestions(ids?)` decide in one change, all when IDs are omitted.

### AGENTS-DOCS-020: Comments on text

`paragraph.comment(from, to, text)` starts a thread on the given UTF-16 range.
`doc.comments` gives the threads, including resolved ones. A thread has `id`, `resolved`,
`messages` (first message and replies), `reply(text)` and `resolve()`, as a sheet's.
Its `at` gives `{ from, to, text, deleted }`, with endpoints `{ paragraph, at }` and the
text currently between them, joined by newlines across paragraphs. A deleted anchor
has empty text at its former place.

### AGENTS-DOCS-021: A live sheet table

`doc.insertSheetTable('Data!A1:D12', { after?, formatting? })` inserts the live range after the
given block, or last. Formatting defaults to true. The block reads as a Markdown pipe table
of its current displayed values.
