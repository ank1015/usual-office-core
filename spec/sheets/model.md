# Sheets: the document model

Everything a spreadsheet keeps besides its cells' inputs, as Google Sheets keeps it: each cell's
format, borders, merged cells, row and column sizes, hidden and frozen rows and columns, and each
sheet's colour, visibility and place. This change is the engine's part: the operations that set
them, what reads them back, and the file that keeps them. The toolbar and the grid that use them
are later changes; until then the app shows none of it.

Stored data: file format

Everything here is through `@usual-office/core/sheets`: operations are `Workbook.apply(op)`, as today,
and refused ones change nothing and throw a `CoreError`. A **range** is
`{ startRow, startCol, endRow, endCol }`, from 0, both ends included, start not after end, inside
the sheet's 1,048,576 rows and 16,384 columns (SHEETS-MODEL-004; `out_of_bounds` otherwise). The
same holds for every `start` and `end` below: rows or columns from 0, both included, `start` not
after `end`. Colours everywhere (text, fill, borders,
tabs) are `#rrggbb`, taken in either case and read back in lowercase; any other colour is
refused with `invalid_format`.

### SHEETS-MODEL-001: Cell formats

A cell's format has these attributes, each one set or not:

| Attribute                                      | Values                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `numberFormat`                                 | `{ kind, pattern? }`, `kind` one of `automatic`, `number`, `percent`, `scientific`, `accounting`, `financial`, `currency`, `currencyRounded`, `date`, `time`, `dateTime`, `duration`, `text`, `custom`; `pattern` a Sheets number format pattern (needed for `custom`) |
| `fontFamily`                                   | a font's name                                                                                                                                                                                                                                                          |
| `fontSize`                                     | in points, 1 to 400                                                                                                                                                                                                                                                    |
| `bold`, `italic`, `strikethrough`, `underline` | `true` or `false`                                                                                                                                                                                                                                                      |
| `textColor`, `fillColor`                       | `#rrggbb` (taken in either case, kept and read back in lowercase)                                                                                                                                                                                                      |
| `horizontalAlign`                              | `left`, `center`, `right`                                                                                                                                                                                                                                              |
| `verticalAlign`                                | `top`, `middle`, `bottom`                                                                                                                                                                                                                                              |
| `wrap`                                         | `overflow`, `wrap`, `clip`                                                                                                                                                                                                                                             |
| `rotation`                                     | degrees from -90 to 90, or `vertical` (letters stacked)                                                                                                                                                                                                                |

- `{ type: 'setFormat', sheet, range, format }` sets the attributes `format` has, on every cell
  of the range, and leaves the others as they were. An attribute given as `null` is unset.
- `{ type: 'clearFormat', sheet, range }` unsets every attribute of every cell of the range.
- `workbook.format(sheet, row, col)` is a cell's format: only its set attributes (`{}` for none).
  `workbook.formats(sheet)` lists `{ row, col, format }` for every cell with an attribute set, in
  row and then column order.
- A value out of its bounds (a size of 0, a colour that is not `#rrggbb`, a rotation of 100) is
  refused with `invalid_format`. A number format's `pattern` is kept as it is given: its syntax
  is not checked here (it is when number formats are shown, a later change).

Formats are kept whether or not the cell has an input, and setting a cell's input leaves its
format as it was.

### SHEETS-MODEL-002: Borders

Borders are on the lines between cells. A border is `{ style, color }`, `style` one of `solid`,
`solidMedium`, `solidThick`, `dashed`, `dotted`, `double`, and `color` `#rrggbb`.

`{ type: 'setBorders', sheet, range, borders }` sets, for the range, any of `top`, `bottom`,
`left`, `right` (its outer lines) and `innerHorizontal`, `innerVertical` (the lines inside it) to
a border, or `null` for none; lines not given are left as they were.

`workbook.borders(sheet)` is `{ horizontal, vertical }`: the horizontal lines that have a border,
each `{ row, col, border }` for the line above row `row` in column `col` (row 0's is the sheet's
top; the line below the last row of a range ending at row 4 is at row 5); and the vertical ones,
each `{ row, col, border }` for the line left of column `col` in row `row`. Both in row, then
column order. So the bottom of A1 and the top of A2 are one line, `{ row: 1, col: 0 }`.

### SHEETS-MODEL-003: Merged cells

- `{ type: 'merge', sheet, range, how }` merges the range: `how` is `all` (one merged cell),
  `horizontally` (one per row of the range) or `vertically` (one per column). Only the top-left
  cell of each merged cell keeps its input; the others' inputs are removed (as Google Sheets
  warns). Overlap is checked against the requested range as a whole: a range that partly overlaps
  an existing merge is refused (`invalid_merge`); existing merges the range contains whole are
  replaced by the merges it makes (so merging A1:B2 horizontally, where A1:B2 was merged, gives
  A1:B1 and A2:B2). A range inside one existing merge does nothing. A merge of one cell (a
  one-cell range, or a one-cell piece of a horizontal or vertical merge) is no merge, and is left
  out.
- `{ type: 'unmerge', sheet, range }` undoes every merge that touches the range; their top-left
  cells keep their inputs.
- `workbook.merges(sheet)` lists the merged ranges, in row and then column order of their
  top-left cells.
- Setting the input of a merged cell that is not its top-left is refused (`invalid_merge`).

### SHEETS-MODEL-004: Rows and columns

- `{ type: 'setColumnWidth', sheet, start, end, width }` and
  `{ type: 'setRowHeight', sheet, start, end, height }` set columns `start` to `end`'s width, and
  rows' height, in whole pixels, from 2 to 2000 (others refused with `out_of_bounds`). Without one, a column is 64 pixels wide and a row 20
  high, as in Excel.
- `{ type: 'hideColumns' | 'showColumns' | 'hideRows' | 'showRows', sheet, start, end }` hide and
  show them.
- `{ type: 'freeze', sheet, rows, columns }` freezes the first `rows` rows and `columns` columns
  (0 for none; at most 100 of each: more is refused with `out_of_bounds`).
- Every sheet has Excel's size: 1,048,576 rows and 16,384 columns (A to XFD), when it is made and
  always. Nothing grows or shrinks it. What is set on the last row or column is kept like
  anything else (an input at XFD1048576; a border on the sheet's bottom edge, the line at row
  1,048,576); a row, column or range past them is refused with `out_of_bounds`.
- `{ type: 'setSheetSize', sheet, rows, columns }` is kept so that what was made when a sheet had
  a size of its own still applies: it checks its numbers (1 to 1,048,576 rows and 1 to 16,384
  columns, others `out_of_bounds`) and changes nothing.
- Inserting rows, columns or cells (`insertRows`, `insertColumns`, `insertCells`) pushes what is
  after them toward the end, and as many last rows or columns go, with what is set on them
  (formats, borders, sizes, hiding). When a cell with an input, a merge or a table would be
  pushed past the last row or column, the insert is refused with `cells_off_sheet`, whose message
  is Excel's: "To prevent possible loss of data, nonblank cells can't be shifted off of the
  worksheet. Select another cell to insert new cells or delete all data from the end of your
  worksheet." So with an input at A1048576, inserting a row anywhere is refused; with A1048576
  empty, the row goes in, the last row goes, and the sheet still has 1,048,576 rows.
- Deleting rows, columns or cells (`deleteRows`, `deleteColumns`, `deleteCells`) removes what is in
  them and pulls what is after them toward the start, and as many empty rows or columns come in
  at the end: the size stays. Every row (or column) can be deleted; the sheet is then empty, at
  the same size.
- A format, rule or other range on every row (or every column) stays on every row (or column)
  when rows (or columns) are inserted or deleted, as a whole column's format does in Excel.
- `workbook.layout(sheet)` is `{ rowCount, columnCount, columns, rows, frozenRows, frozenColumns }`:
  `rowCount` and `columnCount` are 1,048,576 and 16,384; `columns` lists
  `{ col, end?, width?, hidden? }` for the columns with a width set or hidden, each entry a run
  from `col` to `end` (`col` alone without `end`) of neighbours set alike, and `rows` the same for rows
  (`{ row, end?, height?, hidden? }`), in order; what is not set is left out. So hiding rows 5
  and 6 gives `{ row: 5, end: 6, hidden: true }`, and a width on every column one entry,
  `{ col: 0, end: 16383, width }`.

An optional `automatic: true` on `setColumnWidth` sets a minimum width for a column that has
never been manually resized. This width is saved and a later automatic change can grow it.
An ordinary `setColumnWidth` sets the user's width.

### SHEETS-MODEL-005: Sheets

Every sheet is a grid. `workbook.sheets()` lists each one as `{ id, name, color, hidden }`.
The tab colour is `#rrggbb` or `null`, and `hidden` records its visibility.

- `{ type: 'setSheetColor', sheet, color }` sets it, `null` for none.
- `{ type: 'hideSheet' | 'showSheet', sheet }`. The last sheet that is not hidden cannot be
  hidden (`last_visible_sheet`).
- `{ type: 'moveSheet', sheet, to }` moves it to place `to` among the sheets (0 is first), the
  others keeping their order; a place past the last is refused (`out_of_bounds`).
- The last sheet that is not hidden cannot be removed either (`last_visible_sheet`), even while
  hidden ones remain: a workbook always has a sheet to show.
- `{ type: 'duplicateSheet', sheet, id }` adds a copy right after it, with the given ID, named
  `Copy of <name>`, or `Copy of <name> 2`, `3`, … with the smallest number no sheet's name has
  (compared without case). A name is at most 31 characters (SHEETS-TABS-004): where the copy's
  would be longer, `<name>` is cut from its end until the whole name, number included, is 31
  characters. `Copy of ` is 8 characters, so a 31-character name keeps its first 23 characters,
  and its first 21 before ` 2`. When what is left of `<name>` would then end with an apostrophe
  (a name may not, SHEETS-TABS-004), it is cut one more character at a time until it does not. The copy has everything the sheet has: inputs, formats, borders,
  merges, sizes, hidden and frozen rows and columns, colour; it is not hidden.

### SHEETS-MODEL-006: Kept

A spreadsheet snapshot uses format `usual-office/workbook` and version 1. Writing and reopening
it preserves all sheet contents and settings, including runs of rows and columns. The reader
refuses files with any other version.

### SHEETS-MODEL-007: Number entry and display

A date entered with month and day alone uses the current year and displays as day and abbreviated
month, for example `4-Mar`. Entering a US numeric date with a year displays month/day/year.
Entered dates before 1900 stay text. A whole amount entered with a currency symbol or percent sign
displays without decimal places unless the cell already has a matching format.

Numbers in parentheses are negative. Typed numbers preserve their first 15 significant decimal
digits and zero out the rest before storage. These conversions apply at entry and leave formulas
and Text cells alone. Opening a workbook reads stored inputs as they were saved. Negative values
formatted as elapsed time render as hash marks.

### SHEETS-PROTECT-001: Sheet and workbook protection

Review › Manage Protection and the sheet tab's Manage Protection item open the same pane.
Protect sheet takes effect immediately. Selection of locked and unlocked cells is allowed by
default. The other options are Format cells, Format columns, Format rows, Insert columns,
Insert rows, Insert hyperlinks, Delete columns, Delete rows, Sort, Use AutoFilter, Use PivotTable,
Edit objects and Edit scenarios. Use AutoFilter changes the criteria of an existing filter.
Sorting and deleting lines require editable cells throughout the affected range.

Format Cells › Protection sets Locked (initially on) and Hidden (initially off). While the
sheet is protected, a locked cell rejects input and a hidden formula shows its calculated value
on the grid and an empty formula bar. Renaming, moving or removing what a protected sheet's
formulas, charts, pivot tables or validations refer to rewrites their references there, as on
any sheet. A reverse is checked by what it puts back, as the operations that change each part
are; one that changes only those references is allowed (CHANGE-ENV-003). A refused batch
changes nothing. The editor disables
unavailable commands and reports “This sheet is protected. Some parts may be view-only and
can't be changed.”

Allow Edit Ranges opens Unlocked ranges in the pane. A named range permits edits on a protected
sheet, optionally after entering its range password. Pause Protection suspends enforcement on
one sheet in the open session. A sheet password is required to pause, disable, or change
password-protected settings. Resume or reopening restores enforcement. The native version 1
file omits default settings and stores password verifiers with the SpreadsheetML algorithm name,
base64 salt, spin count and base64 hash. Passwords and session grants stay out of snapshots.

Review › Protect Workbook locks workbook structure. Adding, pasting, duplicating, deleting,
renaming, reordering, hiding and unhiding worksheets are refused by the engine until structure
protection is turned off. Cell edits on other sheets continue under their own permissions.

Excel interchange stores the structure lock in `workbookProtection`, the sheet lock and allowed
actions in `sheetProtection`, named editable rectangles in `protectedRanges`, and Locked and
Hidden in cell styles. Reopening a native or Excel file requires fresh session authorization.
Legacy SpreadsheetML password verifiers and salted SHA-512 verifiers are preserved. Removing
an imported workbook structure password requires that password.
