# Slides: tables

A table is DrawingML's `a:tbl` in a graphic frame: a grid of columns and rows whose cells hold
text, with a table style that formats whole rows, columns and bands from the theme.

### SLIDES-TABLE-001: A table

A table object has `columns` (`[{ id, width }]`), `rows` (`[{ id, height }]`), a `style` (a table
style id, SLIDES-TABLE-004), its style options, and its cells. Row and column ids are the
caller's, as every id is, and a cell is named `<table>:<row>:<column>` by them (README). A cell
has a text body (SLIDES-TEXT), `fill`, borders (`left`, `right`, `top`, `bottom`, `diagonalDown`,
`diagonalUp`, each a SLIDES-SHAPE-008 line), `margins` (default 9.6, 4.8, 9.6, 4.8 px), `anchor`,
`vertical`, and a span (`columns`, `rows`) or `merged` when another cell covers it.

A row's `height` is its smallest height. It grows to fit its cells' text when laid out, as
PowerPoint's rows do. A table holds at most 75 rows and 75 columns, as PowerPoint inserts them,
and at most 1,000 of each from a file.

`deck.table(id)` reads a table for the editor: its `style` and `options`, its `columns` and
`rows` with their own sizes, and its `cells` in reading order, each with its name, `row` and
`column` (indexes), its span (`rowSpan`, `columnSpan`, 1 without one), and `merged` when another
cell covers it.

**Acceptance:**

- `addShape { kind: 'table', rows: [{ id: 'r1' }, { id: 'r2' }], columns: [{ id: 'c1' }, { id:
'c2' }, { id: 'c3' }], … }` gives a table whose cell `t1:r2:c3` can take text.
- A row whose text needs more than its height is drawn taller, and the rows below move down.

### SLIDES-TABLE-002: A new table

A table added without a style gets "Medium Style 2 – Accent 1" with a header row and banded
rows, as PowerPoint gives one. Without sizes its columns share the given width, rows are 40 px,
and the table is placed in the middle of the slide, or in the placeholder it fills.

**Acceptance:**

- `deck.table` of a new 3 × 2 table gives three columns of a third of its width, two rows of
  40 px, and six cells `t1:r1:c1` … `t1:r2:c3` with spans of 1.
- A new 3 × 2 table has `options: { firstRow: true, bandRow: true }` and the style's id
  `{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}`.

### SLIDES-TABLE-003: Changing a table

| Operation                                                                        | What it does                                                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `insertRows { table, at, rows }`                                                 | Inserts rows (with their ids) at index `at`, formatted as the row above, or below for `at: 0`                            |
| `deleteRows { table, rows }`                                                     | Deletes rows. Deleting every row deletes the table                                                                       |
| `insertColumns { table, at, columns }`, `deleteColumns { table, columns }`       | The same for columns. Inserting keeps the table's width when it would pass the slide, as PowerPoint does                 |
| `mergeCells { table, from, to }`                                                 | Merges a rectangle of cells into the top-left one; their text joins in reading order                                     |
| `splitCell { cell, rows, columns, ids }`                                         | Splits a cell, or undoes a merge                                                                                         |
| `setColumnWidth { table, column, width }`, `setRowHeight { table, row, height }` | Sizes                                                                                                                    |
| `distribute { table, axis, rows?, columns? }`                                    | Evens the sizes of the rows or columns named, or all                                                                     |
| `updateCells { cells, set }`                                                     | Sets `fill`, borders, `margins`, `anchor` and `vertical` on cells. `cells` lists cells or is `{ from, to }`, a rectangle |
| `setTableStyle { table, style?, options? }`                                      | SLIDES-TABLE-004                                                                                                         |

A rectangle that cuts through a merged cell is refused with `invalid_value`.

**Acceptance:**

- Inserting a row at 1 in a three-row table gives four rows, with the new row's id at index 1.
- `mergeCells` of `r1:c1` to `r2:c2` gives one cell spanning two rows and two columns with the
  four texts joined, and `splitCell` gives back four cells.

### SLIDES-TABLE-004: Table styles

A table style is DrawingML's: a whole-table part and parts for the first and last row and
column, horizontal and vertical bands, and the four corner cells, each with fill, borders and
text colour and weight, mostly from the theme. Its options are `firstRow`, `lastRow`, `bandRow`,
`firstCol`, `lastCol` and `bandCol`.

- The engine has PowerPoint's 74 built-in table styles by their GUIDs and names ("No Style, No
  Grid", "Themed Style 1 – Accent 1", "Light Style 1", "Medium Style 2 – Accent 1", "Dark Style
  2 – Accent 1/Accent 2", …), with their definitions as PowerPoint writes them into the files
  that use them. `deck.tableStyles()` gives them in PowerPoint's gallery order.
- A deck keeps the definitions in `tableStyles.xml` and writes every style it uses, so the file
  opens alike anywhere.
- A cell's resolved formatting takes its own first, then the style's parts in this order, the
  later winning: whole table, bands, first and last column, first and last row, corner cells.

`setTableStyle` with a built-in style the deck does not hold yet writes its definition into the
deck's table styles first.

**Acceptance:**

- `deck.tableStyles()` gives 74 styles, "No Style, No Grid" first and "Dark Style 2 - Accent
  5/Accent 6" last, each with its id, name and group (`light`, `medium`, `dark`).
- `setTableStyle` with Light Style 1 - Accent 1's id on a new table adds its definition to
  `tableStyles.xml`, and the saved .pptx names it.
- A table with `bandRow` in Medium Style 2 – Accent 1 shows alternate rows in accent 1 tints, as
  PowerPoint does, checked against the corpus's PowerPoint pictures.
- Turning off `firstRow` draws the first row like the others.

### SLIDES-TABLE-005: Tables from sheets

Pasting a range copied from a sheet tab (its HTML table) gives a table with the range's values
as shown and the cells' fill, borders and text formatting (P3), as wide as the slide with even
columns, as PowerPoint for the web pastes an HTML table (`173-paste-html-table.jpg`). A table
can be copied to a sheet the same way.

**Acceptance (Chromium):**

- Copying A1:C3 of a sheet and pasting on a slide gives a 3 × 3 table with the same text.

### SLIDES-TABLE-006: Tables in the editor

A table is selected as an object, and its cells inside it. A click in a cell of a selected table
(or a click on an unselected table's cell, as in PowerPoint) starts editing that cell's text with
the text editing of SLIDES-EDIT-007, its target the cell's name. Dragging across cells selects a
rectangle of them, drawn with a translucent blue fill, and the Home tab's font and paragraph
commands then act on every selected cell's whole text. The table's outline keeps its eight
handles; resizing the table scales its columns and rows.

**Acceptance (Chromium):**

- Insert › Table › 3 x 2 adds a 3 × 2 table in Medium Style 2 – Accent 1 (a dark accent header
  row, banded rows) in the middle of the slide, selected, with the Table tab shown.
- Clicking in the table's second cell and typing "Q1" puts "Q1" in `t:r1:c2`; Tab goes to the
  next cell, Shift-Tab back; Tab in the last cell adds a row (`insertRows`) and goes to its first
  cell, in the same undo step as nothing else.
- Arrow keys at the text's start or end move to the next cell in that direction.
- Dragging from the first cell to the second row's second cell selects those four cells;
  Table › Merge merges them into one cell spanning two rows and columns.
- Pointing at a column's inner border shows a ↔ cursor; dragging it 40 px right makes the column
  40 px wider and the next 40 px narrower (`setColumnWidth` twice), one undo step; dragging a
  row's bottom border makes it taller (`setRowHeight`).
- A click just above a column, on the table's top edge, selects the column's cells; just left of
  a row, the row's.
- With cells selected, Delete clears their text; with the table selected, Delete deletes it.
- Bold with two cells selected makes both cells' text bold, as one undo step.
- A row whose text grows past its height pushes the rows below down as typed, and the table's
  outline follows.
