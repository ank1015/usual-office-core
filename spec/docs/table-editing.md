# Editing document tables

### DOCS-TABLE-101: Insertion and surrounding paragraphs

A table goes at the body caret. Text after the caret follows the table in its paragraph.
Inserting at the end of a paragraph uses the following body paragraph when available.
A final ordinary or live table always has a writable body paragraph below it, including
when opening an older file. Document End and clicking below the grid reach that paragraph.
Enter at the very start of a table-first document creates a paragraph above it.

### DOCS-TABLE-102: Arrow keys and Tab

Left and Right cross the first and last cell boundaries into adjacent body text. Up from
any cell on the first row and Down from any cell on the last row can leave the grid on
the outer line of that cell. Arrows from adjacent prose enter the table. Tab and Shift+Tab
select the destination cell's contents so typing replaces them. Tab in the last cell adds a row.

### DOCS-TABLE-103: Selecting and deleting

Clicking to the left of a row, above a column or on the top-left table handle selects the
row, column or whole table. Select All in a cell first selects the table, then the document.
Backspace or Cut on the whole table removes it in one undoable step. Forward Delete clears
the selected cells. A click inside a cell beside a column border places the caret in that cell.

### DOCS-TABLE-104: Cell context menu

Right-clicking a cell or pressing Shift+F10 in it opens its menu. It offers insertion above,
below, left and right and deletion of rows, columns and the table. Commands act on the clicked
cell or the existing cell selection containing it. Undo restores the removed structure.

### DOCS-TABLE-105: Resizing

Dragging a row's bottom border changes its minimum height. Dragging the bottom-right handle
resizes the table's columns and rows proportionately, subject to the available width and
the space required by cell contents. Releasing the pointer commits one undoable edit.

### DOCS-TABLE-106: Structured clipboard

Copying a rectangular selection produces an HTML table and plain text with rows on separate
lines and cells separated by tabs. Pasting into body text inserts that grid at the caret.
Pasting into a compatible cell range puts each source cell's contents in the corresponding
destination cell. Copying or cutting a whole table preserves its formatting, merged cells
and paragraphs. A body selection enclosing a table preserves its block order on paste.

### DOCS-TABLE-107: Rich and nested tables

HTML paste keeps tables, cell spans, links and surrounding paragraphs in source order.
Pictures with clipboard bytes become inline pictures. Web pictures without bytes retain a link.
Insert Table or paste at a caret in a cell nests the table there. A selected destination
range still accepts a compatible copied grid. Nested cells remain editable after saving
and after a Word round trip.

### DOCS-TABLE-108: Grid editing

Split Cells asks for the number of columns and rows and whether to merge the selection
before splitting. Splitting a merged rectangle to its original dimensions restores its grid.
Deleting a band from a merged cell contracts its span. Backspace removes selected rows
or columns and Delete clears them. Delete removes an empty first paragraph before a table.
Tab appends a row with the previous row’s formatting. Cell paragraphs use single spacing
and no space after by default.

### DOCS-TABLE-109: Table design and layout

The style gallery groups plain, grid and list styles and offers Clear. Header Row, Total
Row, Banded Rows, First Column, Last Column and Banded Columns control conditional styles.
Word import and export preserve table styles, their conditions and cell line breaks.
Borders can be applied to individual edges with a chosen line style, colour and weight.
Table Layout supports selecting bands, sizing and distributing them, AutoFit, cell
alignment and margins, repeating headers, sorting, properties and alternative text.
Hover controls select and insert bands. The cell context menu offers clipboard, insertion,
deletion, merge, split, distribution, properties and comment commands.
