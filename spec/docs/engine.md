# Documents: the engine

The document model and its editing operations are defined in Rust and exposed through `@usual-office/core`.

## The document

### DOCS-MODEL-001: Creating a document

`Document.create()` creates one document with a Normal paragraph named `p1` on Letter paper with one-inch margins.

### DOCS-MODEL-002: Reading it

`document.view()` gives `the page, body blocks, header, footer and notes`:

- `page`: `{ width, height, margins: { top, right, bottom, left } }`, in points (Letter is
  612 × 792, margins 72).
- Paragraph blocks, in order, each:
  `{ id, style, runs, label?, align?, indentLeft?, indentRight?, indentFirst?, spaceBefore?, spaceAfter?, lineSpacing?, list?, mark? }`.
  - `style`: a style's name (DOCS-MODEL-003).
  - `runs`: `[{ text, bold?, italic?, underline?, strike?, script?, font?, size?, color?, highlight? }]`,
    its text in pieces by their marks: `script` is `'sub'` or `'super'`, `size` in points,
    `color` and `highlight` as `#RRGGBB`. A mark left out is the style's. Runs side by side are
    never the same in every mark, and none is empty: an empty paragraph has no runs.
  - What is left out of a paragraph is its style's: `align` (`'left' | 'center' | 'right' | 'justify'`),
    `indentLeft`, `indentRight` and `indentFirst` (points; a first line indent below 0 hangs),
    `spaceBefore` and `spaceAfter` (points), `lineSpacing` (a multiple of a line: 1, 1.15, 2).
  - `list`: `{ kind: 'bullet', level, bullet? }` or `{ kind: 'number', level, format? }`,
    `level` 0 to 8. `bullet` is its character (`•` when left out, then `○`, `▪` by level, over
    again); `format` is one of `'1.'`, `'1)'`, `'(1)'`, `'a.'`, `'a)'`, `'(a)'`, `'A.'`, `'A)'`,
    `'i.'`, `'i)'`, `'I.'`, `'I)'` (`'1.'`, `'a.'`, `'i.'` by level when left out, over again).
  - Tab stops are a paragraph list of position (points), alignment and leader. The page's
    default tab interval is in points. Paragraph properties include direction, contextual
    spacing, borders, shading and the pagination controls of DOCS-PARA-101. Exact and
    minimum line spacing measure the line height in points.
  - `label`: what a list paragraph shows before its text: its bullet, or its number in its
    format (`3.`, `b)`, `iv.`). A numbered paragraph counts the numbered paragraphs at its level
    before it, back to the last paragraph at a lower level or not in a list; one at a level
    below restarts those above it. A paragraph with a numbering instance uses the independent counters and level definitions of DOCS-PARA-103.

Text is counted in UTF-16 code units, as JavaScript's `length`: an offset `at` is between two
of them, 0 the paragraph's start. A tab occupies one position in a paragraph. Raw newline and carriage return characters are refused.

### DOCS-MODEL-009: Paragraph mark

A paragraph can carry optional direct character formatting in `mark` (font, size, bold,
italic, underline, strikethrough, script, color and highlight). It defaults to the paragraph's
style. `setParagraph` can replace it or clear it with `settings.mark: null`. An empty paragraph
inherits those marks when text is inserted without explicit marks. It is saved in version 1
documents and as paragraph mark run properties in Word files.

### DOCS-MODEL-003: Its styles

The styles every document has, as Word's built-in ones, given by `document.docStyles()`, each
`{ name, font, size, color, bold?, italic?, align?, spaceBefore, spaceAfter, lineSpacing, indentLeft?, indentRight?, letterSpacing?, next? }`:

| Style                        | Font          | Size | Colour    | Other                                       | Before | After | Line | Next   |
| ---------------------------- | ------------- | ---- | --------- | ------------------------------------------- | ------ | ----- | ---- | ------ |
| Normal                       | Calibri       | 11   | `#000000` |                                             | 0      | 8     | 1.08 |        |
| No Spacing                   | Calibri       | 11   | `#000000` |                                             | 0      | 0     | 1    |        |
| Heading 1                    | Calibri Light | 16   | `#2F5496` |                                             | 12     | 0     | 1.08 | Normal |
| Heading 2                    | Calibri Light | 13   | `#2F5496` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 3                    | Calibri Light | 12   | `#1F3763` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 4                    | Calibri Light | 11   | `#2F5496` | italic                                      | 2      | 0     | 1.08 | Normal |
| Heading 5                    | Calibri Light | 11   | `#2F5496` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 6                    | Calibri Light | 11   | `#1F3763` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 7–9                  | Calibri Light | 11   | `#1F3763` |                                             | 2      | 0     | 1.08 | Normal |
| Caption                      | Calibri       | 9    | `#44546A` | italic                                      | 0      | 0     | 1.08 | Normal |
| Footnote Text / Endnote Text | Calibri       | 10   | `#000000` |                                             | 0      | 0     | 1.08 |        |
| Title                        | Calibri Light | 28   | `#000000` | letter spacing −0.5 pt                      | 0      | 0     | 1    | Normal |
| Subtitle                     | Calibri       | 11   | `#5A5A5A` | letter spacing 0.75 pt                      | 0      | 8     | 1.08 | Normal |
| Quote                        | Calibri       | 11   | `#404040` | italic, centred, indented 43.2 pt each side | 10     | 8     | 1.08 |        |

The built-in collection also includes Heading 7–9, Header, Footer, Hyperlink, Intense Quote,
List Paragraph, List Bullet, List Number, Caption, Emphasis, Subtle Emphasis, Intense Emphasis,
Strong, Book Title, Footnote Text, TOC Heading and TOC 1–9. A document can override a built-in
or define a paragraph or character style. Each definition has a stable key, display name,
optional base, next and linked styles, and its own sparse formatting. Paragraphs and runs
reference these keys. `document.docStyles()` resolves inheritance for display, while native
files and Word export retain the definitions. `setStyle { key, definition }` replaces a
definition, and its inverse restores the previous definition or removes a newly created one.

A list paragraph at level `n` is indented `36 × (n + 1)` points on the left, its first line
hanging 18 points, where its label is (unless the paragraph sets its own indents).

## Changing it

An operation identifies a paragraph by ID. Unknown IDs and offsets beyond the paragraph are refused. Paragraph IDs are the caller's, unique in their
document; one already there is refused.

### DOCS-MODEL-004: Text

- `insertText { paragraph, at, text, marks? }` puts `text` at `at`. With `marks` (every
  mark it sets, as a run gives them), the text has those; without, it has the marks of the
  text before `at`, or after it at the paragraph's start, or none in an empty paragraph.
- `deleteText { paragraph, from, to }` takes out the text from `from` to `to`.
- `formatText { paragraph, from, to, marks }` sets marks on that text: each mark in
  `marks` a value, or `null` to take it out (back to the style's).

### DOCS-MODEL-005: Paragraphs

- `splitParagraph { paragraph, at, id }` (Enter) ends the paragraph at `at`: its text from
  there goes to a new paragraph `id` after it, with its style and what it sets. Split at the end
  of its text, a paragraph whose style has a next style gives the new one that style.
- `joinParagraphs { paragraph }` (Backspace at the next one's start) puts the text of the
  paragraph after `paragraph` at its end, with its marks, and takes that one out. Refused on the
  last paragraph.
- `setParagraph { paragraph, style?, settings? }`: its style, and what it sets apart from
  it (`align`, `indentLeft`, `indentRight`, `indentFirst`, `spaceBefore`, `spaceAfter`,
  `lineSpacing`, `list`), each a value or `null` to take it out. A style that is not one of
  DOCS-MODEL-003 is refused.
- `insertParagraphs { after, paragraphs }` puts paragraphs (as `document.view()` gives them,
  without `label`) after the paragraph `after`, or first when `after` is `null`.
- `removeParagraphs { paragraphs }` takes those out. A document keeps at least one
  paragraph: removing all of them is refused.
- `setDoc { paragraphs }` makes the document these paragraphs (at least one), its page as
  it was.

### DOCS-MODEL-006: Undo

Every one of these gives back the operations that reverse it (decision 0012): applied, they
make the document as it was before, every run, mark, setting and ID.

### DOCS-MODEL-008: Native file

Version 1 stores one document under `doc` and an optional array of comment threads under `comments`. Reopening preserves the page, blocks, paragraph IDs, marks, note bodies, threads and settings.

### DOCS-PERF-BOUNDARY-001: Editing and saving long documents

In the mixed 120-page boundary workload, typing a character, splitting a paragraph, pasting a page,
undoing the paste or toggling bold takes one engine call for the edit and its resolved changes. Applying those
changes to the editor's view must reproduce a fresh full view, including review data. An edit is
committed to the workbook's log as one change; edits made while a commit is being written share
the next commit, and the document is folded into its record once that frame has painted
(CHANGE-LOG-006). Reopening after an immediate close must retain the last edit and its history,
and a closing commit never undoes a rename or delete made in another tab. Browser storage stays at version
1, so a tab of an earlier build keeps saving.
