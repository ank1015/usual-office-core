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

### DOCS-TABLE-107: Live Sheet Tables

Insertion selects the linked table and shows its contextual controls. Delete, Backspace,
Cut or the table's Delete Table menu command removes the object. Cut and paste within the
workbook retain the link. Left, Up and Shift+Tab exit before the table. Right, Down, Tab
and Escape exit after it. Navigation from adjacent prose can select the object. Deleting
toward it from adjacent prose removes it. Document End and Select All include the final
body paragraph. Returning from Edit in Sheet restores object selection and its controls.
