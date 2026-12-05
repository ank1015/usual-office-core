# Sheets: the editor's look

The editor fills the window with a workbook header, the command ribbon, the formula bar,
the grid, the sheet strip, and the status bar, as Excel for the web has them. Their sizes,
places and look are `spec/sheets/ribbon.md`'s (SHEETS-RIBBON-001), after
`spec/reference/excel/`.

Stored data: none.

### SHEETS-CHROME-001: The editor fills the window

The editor fills the viewport at window sizes from 800 × 600. The grid takes the height
left. The page itself never scrolls. The grid, overflowing ribbon commands, and the sheet tab
list scroll independently within the editor.

### SHEETS-CHROME-002: The header

The header has, from the left: a link named "Back to the workspace", in the place and the
48px square of Excel's app launcher (with its hover), showing the app's logo (logo A, as on the
workspace page), an image named "Usual Office", which opens the workspace; the text box "File
name"; for a file on the account, Excel's cloud icon (a green tick once every change made here
has reached the account, a blue one while some are still to be sent); and the status
(`role="status"`). What the file name and the status do is as before.

### SHEETS-CHROME-003: The toolbar

The Home command groups expose the existing Formatting toolbar controls. The command tabs
switch groups without changing the active selection. A command remains reachable when the
ribbon is narrow. See SHEETS-RIBBON-001 and SHEETS-RIBBON-002.

### SHEETS-CHROME-004: Collapsing the ribbon

"Ribbon Display Options" at the ribbon's right end has Always Show and Collapse. Collapse hides
the ribbon: the formula bar moves up below the command tabs, and the grid takes the height that
was the ribbon's. Choosing a tab, or "Show the ribbon" in the tab row, shows it again. Both
return focus to the cell input. Reopening starts with Home shown.

### SHEETS-CHROME-005: The formula bar

Below the command groups (under the command tabs when the groups are hidden), from the left: a text box named
"Name box" holding the selected cell's address (as `A1`), the button "Insert function" (fx), and
the text box "Cell input", which holds what the selected cell was given (as before), and takes the rest of the row.
When the selected cell changes, the name box holds the new one's address. What typing in the name box does is
`spec/sheets/grid.md`'s, not this change's.

### SHEETS-CHROME-006: The bottom bar

Below the grid: previous and next sheet navigation, "All sheets", the tab list "Sheets"
(`spec/sheets/tabs.md`), and "Add", after the tabs, which does what SHEETS-TABS-002 says.
The status bar sits below this strip.

### SHEETS-CHROME-007: The cells' text

The cells show their text in Calibri (Carlito where Calibri is not installed), at 11 points
(14⅔ CSS pixels), as the Font box ("Calibri (Body)") and the Font Size box say.
