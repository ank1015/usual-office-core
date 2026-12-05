# Documents: the engine

A document is a tab of the `doc` kind (decision 0029): paragraphs of runs of text. This says
what the engine (`packages/core`) does with one. Phase 1 of `docs/plans/docs.md`.

Stored data: file format

## The document

### DOCS-MODEL-001: Adding a document

`addTab { id, name, kind: 'doc' }` adds a document after the last tab: one empty paragraph, its
ID `p1`, style `Normal`, and its page Letter with 1 inch margins. It is a tab as every other
(decision 0020): renamed, moved, coloured, hidden, copied (`duplicateSheet`, its paragraphs
with their IDs) and removed as one; it has no cells.

### DOCS-MODEL-002: Reading it

`Workbook.doc(sheetId)` gives `{ page, paragraphs }`:

- `page`: `{ width, height, margins: { top, right, bottom, left } }`, in points (Letter is
  612 × 792, margins 72).
- `paragraphs`, in order, each:
  `{ id, style, runs, label?, align?, indentLeft?, indentRight?, indentFirst?, spaceBefore?, spaceAfter?, lineSpacing?, list? }`.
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
  - `label`: what a list paragraph shows before its text: its bullet, or its number in its
    format (`3.`, `b)`, `iv.`). A numbered paragraph counts the numbered paragraphs at its level
    before it, back to the last paragraph at a lower level or not in a list; one at a level
    below restarts those above it.

Text is counted in UTF-16 code units, as JavaScript's `length`: an offset `at` is between two
of them, 0 the paragraph's start. A paragraph's text has no line breaks or tabs: `\n`, `\r`
and `\t` are refused where text is given.

### DOCS-MODEL-003: Its styles

The styles every document has, as Word's built-in ones, given by `Workbook.docStyles()`, each
`{ name, font, size, color, bold?, italic?, align?, spaceBefore, spaceAfter, lineSpacing, indentLeft?, indentRight?, letterSpacing?, next? }`:

| Style      | Font          | Size | Colour    | Other                                       | Before | After | Line | Next   |
| ---------- | ------------- | ---- | --------- | ------------------------------------------- | ------ | ----- | ---- | ------ |
| Normal     | Calibri       | 11   | `#000000` |                                             | 0      | 8     | 1.08 |        |
| No Spacing | Calibri       | 11   | `#000000` |                                             | 0      | 0     | 1    |        |
| Heading 1  | Calibri Light | 16   | `#2F5496` |                                             | 12     | 0     | 1.08 | Normal |
| Heading 2  | Calibri Light | 13   | `#2F5496` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 3  | Calibri Light | 12   | `#1F3763` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 4  | Calibri Light | 11   | `#2F5496` | italic                                      | 2      | 0     | 1.08 | Normal |
| Heading 5  | Calibri Light | 11   | `#2F5496` |                                             | 2      | 0     | 1.08 | Normal |
| Heading 6  | Calibri Light | 11   | `#1F3763` |                                             | 2      | 0     | 1.08 | Normal |
| Title      | Calibri Light | 28   | `#000000` | letter spacing −0.5 pt                      | 0      | 0     | 1    | Normal |
| Subtitle   | Calibri       | 11   | `#5A5A5A` | letter spacing 0.75 pt                      | 0      | 8     | 1.08 | Normal |
| Quote      | Calibri       | 11   | `#404040` | italic, centred, indented 43.2 pt each side | 10     | 8     | 1.08 |        |

A list paragraph at level `n` is indented `36 × (n + 1)` points on the left, its first line
hanging 18 points, where its label is (unless the paragraph sets its own indents).

## Changing it

Each operation names its document by `sheet` (the tab's ID) and a paragraph by its ID. One
naming a tab that is not a document, a paragraph that is not there, or an offset past its
paragraph's text is refused, saying which. Paragraph IDs are the caller's, unique in their
document; one already there is refused.

### DOCS-MODEL-004: Text

- `insertText { sheet, paragraph, at, text, marks? }` puts `text` at `at`. With `marks` (every
  mark it sets, as a run gives them), the text has those; without, it has the marks of the
  text before `at`, or after it at the paragraph's start, or none in an empty paragraph.
- `deleteText { sheet, paragraph, from, to }` takes out the text from `from` to `to`.
- `formatText { sheet, paragraph, from, to, marks }` sets marks on that text: each mark in
  `marks` a value, or `null` to take it out (back to the style's).

### DOCS-MODEL-005: Paragraphs

- `splitParagraph { sheet, paragraph, at, id }` (Enter) ends the paragraph at `at`: its text from
  there goes to a new paragraph `id` after it, with its style and what it sets. Split at the end
  of its text, a paragraph whose style has a next style gives the new one that style.
- `joinParagraphs { sheet, paragraph }` (Backspace at the next one's start) puts the text of the
  paragraph after `paragraph` at its end, with its marks, and takes that one out. Refused on the
  last paragraph.
- `setParagraph { sheet, paragraph, style?, settings? }`: its style, and what it sets apart from
  it (`align`, `indentLeft`, `indentRight`, `indentFirst`, `spaceBefore`, `spaceAfter`,
  `lineSpacing`, `list`), each a value or `null` to take it out. A style that is not one of
  DOCS-MODEL-003 is refused.
- `insertParagraphs { sheet, after, paragraphs }` puts paragraphs (as `Workbook.doc` gives them,
  without `label`) after the paragraph `after`, or first when `after` is `null`.
- `removeParagraphs { sheet, paragraphs }` takes those out. A document keeps at least one
  paragraph: removing all of them is refused.
- `setDoc { sheet, paragraphs }` makes the document these paragraphs (at least one), its page as
  it was.

### DOCS-MODEL-006: Undo

Every one of these gives back the operations that reverse it (decision 0012): applied, they
make the document as it was before, every run, mark, setting and ID.

### DOCS-MODEL-007: Changes made at the same time

A change placed after another that it did not see (decision 0011) has its places moved past
that one, so both are kept:

- Text put in one paragraph by two at once: both stay, the one placed first before the other
  where both were put at one offset.
- Text put inside text another took out stays, where that text was. Text both took out is taken
  out once. A format on text another took out is made on what remains of it.
- After a split, what was at or after its offset is in the new paragraph, at its offset there;
  text taken out across a split is taken out of both paragraphs.
- After a join, what was in the paragraph joined is in the first, after the text it had.
- An edit to a paragraph another took out (`removeParagraphs`, joined away, or not in a
  `setDoc`) is dropped. Paragraphs put after one another took out go where it was.
- A document written whole (`setDoc`) moved past an edit made at the same time has that edit made
  in it, on its paragraph where it is still there, as a page's (decision 0022).

### DOCS-MODEL-008: Kept in the file

A workbook with a document is written at a new file version and opened again the same, every
paragraph, run, mark, setting, ID and its page. A workbook without one is written as before.
Every earlier version still opens.
