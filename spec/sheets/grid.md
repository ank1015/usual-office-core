# Sheets: the grid

The grid of a sheet as Excel has it: Excel's 1,048,576 rows and 16,384 columns, drawn only where
they are in view, ranges selected with the mouse and the keyboard, moving as Sheets
moves, and the name box.
Every sheet has Excel's size; its rows' and columns' sizes are the workbook's
(`spec/sheets/model.md`, SHEETS-MODEL-004).

Not asked for here: showing formats, merges, hidden rows and columns, or frozen ones (each comes
with the change that makes it); resizing, inserting or deleting rows and columns; the selection's
summary; copying and pasting; the fill handle; names of other sheets in the name box.

Stored data: none.

Shortcuts are written with Ctrl; on a Mac, ⌘ does what Ctrl does.

### SHEETS-GRID-001: Rows and columns

The grid (`role="grid"`, named "Sheet") has a header (`role="columnheader"`) above each column,
named by its letters (`A`, …, `Z`, `AA`, …, `XFD`), and a header (`role="rowheader"`) before each row,
named by its number from 1. Each cell is a `gridcell` named by its address (`A1`). In the top-left
corner, above the row headers and before the column headers, is a button named "Select all".

Every sheet has 1,048,576 rows and 16,384 columns (A to XFD), as Excel's: the grid has them all.
Each column is as wide, and each row as tall, as the sheet's layout says: a new sheet's columns are
64 pixels wide and its rows 20 pixels tall, as Excel's.

The grid element is what scrolls, in both directions; the headers stay where they are as it does
(the column headers at its top, the row headers at its left). Only the cells in view, and at most 10 rows
and 10 columns around them, are in the page, wherever the view is: with the default sizes
(64 × 20 pixels), that is never more than 2,500 cells in a window up to 1920 × 1080. Row 1,048,576
and column XFD are drawn as row 1 and column A are.

### SHEETS-GRID-002: Scrolling as Excel's grid scrolls

There is nothing after the last row: no button or box to add rows (a sheet has all it can have).
As in Excel, the grid scrolls over the part of the sheet in use (the last row and column holding
something, the active cell, the frozen rows and columns) and a view's worth more; scrolling on past
that end goes on, the scrolled area growing as it does, to row 1,048,576 and column XFD. The grid
never makes the page taller or wider than the browser can lay out, however far it is scrolled.

The browser's scroll bars are not shown. In their place are Excel's: thin bars over the right edge
of the cells (`role="scrollbar"`, named "Vertical scroll bar") and over their bottom edge
("Horizontal scroll bar"), each with a thumb as long as the view is of the scrolled area and where
the view is in it. They show while the grid scrolls (and stay while the pointer is on them),
and are hidden otherwise, when they take no clicks: the cells under them do. Dragging a thumb scrolls the grid as far; clicking a bar off its thumb
scrolls by a view that way.

### SHEETS-GRID-003: The selection

The selection is one or more ranges, and one cell in it is the active cell: the one typing goes
into, whose input the "Cell input" box holds. Every cell of the selection is `aria-selected="true"`;
every other cell in the page is `aria-selected="false"`. A spreadsheet opens with A1 selected and
active.

The name box (SHEETS-CHROME-005) shows the active cell's address. Its selection tooltip shows
the last range as `B5:C8`, with whole rows written as `2:6` and whole columns as `B:D`.

The selection is drawn with a 2-pixel border in Excel's green round its last range, and the headers
of its rows and columns are highlighted: light green, green text, and a green line on their inner
edge (the column header's bottom, the row header's right). Where the range is on the sheet's first
row or first column, against the headers, that green line is its edge there: the cells draw no
line of their own beside it, so that there is one line between the header and the cells, not two.

### SHEETS-GRID-004: Selecting with the mouse

- Clicking a cell selects it alone, and makes it active.
- Dragging from a cell to another selects the range between them; the cell the drag started on
  is active.
- Shift-clicking a cell selects the range from the active cell to it; the active cell stays.
- Clicking a column header selects the whole column, and a row header the whole row; the
  column's first cell, or the row's, is active. Dragging across headers selects the columns or
  rows between; Shift-clicking a header selects from the active cell's column (or row) to it.
- "Select all" selects every cell of the sheet; A1 is active.
- Ctrl-clicking a cell, or Ctrl-dragging, adds a range to the selection, and the cell clicked is
  active; the ranges selected before stay selected.

### SHEETS-GRID-005: Moving with the keyboard

When the cell is not being edited:

- An arrow key moves the active cell one cell that way, and selects it alone. At the sheet's
  edge, it stays.
- Ctrl+arrow moves to the data's edge, as Sheets does. Going that way from the active cell: if
  the active cell and the next one both hold something, it moves to the last cell of that run of
  cells holding something (the one before the first empty cell, or the sheet's edge); otherwise
  it moves to the first cell holding something; if there is none, to the sheet's edge.
- Shift+arrow moves one edge of the last range by one cell, and the active cell stays. Shift+Up
  and Shift+Down move its far horizontal edge, Shift+Left and Shift+Right its far vertical edge.
  The far edge is the one the active cell is not on: the bottom when the active cell is on the
  top edge only, the top when it is on the bottom edge only, and the bottom when it is on both
  (a range one row high) or on neither (inside the range, as after Ctrl+A); the same for left
  and right, the right edge standing for the bottom. An edge that moves past the other makes it
  the far one (B2:C3 with B2 active: Shift+Up gives B2:C2, Shift+Up again B1:C2). At the sheet's
  edge it stays.
- Ctrl+Shift+arrow moves the far edge as Ctrl+arrow would move from the cell where that edge
  meets the active cell's column (for Up and Down) or row (for Left and Right).
- The selection always holds the active cell: when a moved edge ends on the other side of the
  active cell's row (or column), the other edge becomes the active cell's row (or column). So
  with B3 active in A1:XFD1048576 (after Ctrl+A), Ctrl+Shift+Up on an empty sheet gives A1:XFD3.
- Home moves to column A of the active cell's row; Ctrl+Home to A1; Ctrl+End to the cell in the
  last row holding something and the last column holding something (A1 when nothing does).
- Page Down and Page Up: let N be the number of rows wholly in view before the key. The active
  cell moves down (or up) by N rows, stopping at the last (or first) row, and the grid scrolls so
  that the first row wholly in view is N rows further down (or up), as far as it can. Then, as
  after every move, the active cell is brought into view as the paragraph below says; where the
  two differ (rows of different heights, a tall last row), bringing the active cell into view
  wins.
- Alt+Page Down and Alt+Page Up move and scroll a viewport of columns right and left.
- Ctrl+A first selects the contiguous region around the active cell, bounded by blank rows and
  columns. A second press selects the sheet. With no neighbouring data on an empty cell it
  selects the sheet immediately. The active cell stays where it is.
- Shift+Space selects the whole rows of the last range, and Ctrl+Space its whole columns; the
  active cell stays.
- Delete or Backspace empties every cell of the selection, every range of it, as one change.

Enter moves down and Tab moves right, after committing any edit. Shift reverses the direction.
When several cells are selected, Enter cycles through them by column and Tab by row, wrapping
and keeping the range selected. F2 or a double-click edits the cell's current input.

Each move keeps the active cell wholly in view: the grid scrolls as little as it can to show it.
A cell taller or wider than the view cannot be wholly in view: its top edge and left edge are
brought into view instead.

### SHEETS-GRID-006: The name box

The name box can now be typed into. Enter selects the cell or range typed (`C5`, `c5`, `B2:D4`,
`D4:B2`, which is the same range, `B:B` for the whole column, `3:3` for the whole row), makes its
top-left cell active, scrolls it into view, and gives the keyboard back to the cells: any address
of the sheet, up to `XFD1048576`, the grid scrolling there. A sheet-qualified address can open another sheet. An existing range name goes to the range it
refers to. A valid new name defines a workbook-scoped name for the selection's last range.
Invalid addresses and names keep the existing selection. Enter and Escape give the keyboard
back to the grid.

### SHEETS-GRID-008: AutoSum from the grid

Alt+= or Cmd+Shift+T proposes a SUM of the contiguous numeric run immediately above the active
cell, or to its left when there is none above. With a range selected, it writes column totals
below that range as a single change. For a single selected row it writes a row total at its
right.

### SHEETS-GRID-009: Grid shortcuts and focus

Ctrl/Command+5 toggles strikethrough and Ctrl/Command+1 opens Format Cells. Ctrl+; enters the
current local date and Ctrl+Shift+; the current local time. Consecutive date and time shortcuts in the same entry have a separating space. Ctrl+9 and Ctrl+0 hide the selected
rows and columns respectively, and adding Shift unhides them. Shift+F11 adds a sheet before the active sheet.
Shift+F10 or the context-menu key opens Cell actions at the active cell.

Undo and redo also work when the keyboard is on a task pane's controls. Paste, Insert Checkbox
and completed menu commands return the keyboard to the grid. The Formula Bar shows its caret
only during an edit.

### SHEETS-GRID-010: Wheel and hidden boundaries

A typical vertical wheel tick scrolls about six default rows at 100% zoom. Ctrl/Command+wheel
changes sheet zoom in ten-percentage-point steps. A hidden run has a double line at its header
boundary. Double-clicking the line, or activating it by keyboard, shows the hidden rows or
columns again.

### SHEETS-GRID-011: Dragging a selection border

Drag a single selection's border to move the cells and select the destination. Alt-drag copies
the cells with normal relative formula translation. Shift-drag inserts cells at the destination,
shifting cells down when dragging a horizontal border or right when dragging a vertical border.
Formulas and defined names referring to a moved cell or a range wholly inside the move follow it,
including references from another sheet and references written with dollar signs. The move and
its reference changes undo together.

### SHEETS-GRID-012: Cell formatting as Excel draws it

Text sits at the bottom of its cell unless aligned otherwise, and top, centre, bottom, justify
and distributed vertical alignment are honoured. Fill alignment repeats the text across the
cell, distributed spreads its words, and shrink to fit makes it smaller to fit the cell. Text
that does not fit is clipped at the cell's edge without an ellipsis. A filled cell hides the
gridlines around it. Pattern fills draw Excel's dots and lines in their two colours, gradient
fills run at their angle or out from their centre, and every border style is drawn with its
own dashes, dots and weight, as are diagonal lines. Accounting underlines span the cell. A row
without a set height grows to its largest font. A sheet opens at 100% whatever zoom its file
keeps. Table styles take the workbook theme's colours. A data bar of Excel 2007 fades from its
colour to white without a border, and icon sets are drawn as Excel's.

### SHEETS-CLIP-004: Clipboard commands

Copy and cut show a moving dashed border and a status message. Enter pastes the active copy into
the selection. The ribbon and context menu offer the same Paste Special choices. Formulas only and
Link to source are available for a copied range from the workbook. The Insert submenu offers Insert Copied Cells with Shift
Cells Right and Shift Cells Down while a copy is active. A floating Paste Options button at the
bottom-right of the pasted range lets users reapply the last paste in another mode as one undo step.
It shows a clipboard icon, Ctrl, and a dropdown arrow. The menu lists Paste, the six Paste
Special commands, and a disabled Split Text to Columns command.

### SHEETS-GRID-007: Fitting numbers and showing formula errors

General numbers that are too wide lose decimal places or switch to scientific notation.
A formatted number or date that cannot fit shows hash marks across the cell. The formula bar
keeps the input. Entering a number with a format or a date can grow a column that has never
been resized enough to display it. The new width is saved and can grow further with later
entries. A column with a user-set width keeps that width, including when it was set to the
default width. ISO dates pasted from text follow the same width rules. Formatting cells alone does not grow the column.

Formula errors show in the cell's ordinary text and fill with a green corner marker. Selecting
the cell shows an Error checking button that identifies the error.

### SHEETS-MENU-001: Cell and header context menus

Right-clicking a cell or header opens its menu with a formatting toolbar. The cell menu groups
clipboard, insert and delete, filter and sort, formatting, links, and review commands. A submenu
opens beside its parent only when an action is available. The select-all corner selects the
whole sheet and opens the cell menu.

### SHEETS-MENU-002: Context actions on selections and annotations

The multi-area menu omits commands that require one area. Clear Contents applies to every area
and structural line commands apply to the distinct selected rows or columns in one undo step.
A header menu can unhide lines inside its selection and offers AutoFit and Custom size.
Commented, noted, and linked cells offer actions for the existing annotation or link.
