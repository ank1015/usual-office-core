# Sheets: the editor's look

The editor fills the window with a workbook header, the command ribbon, the formula bar,
the grid and the shared workbook status bar, as Excel for the web has them. Their sizes,
places and look are `spec/sheets/ribbon.md`'s (SHEETS-RIBBON-001), after
the source repository’s `spec/reference/excel/`.

Stored data: none.

### SHEETS-CHROME-001: The editor fills the window

The editor fills the viewport at window sizes from 800 × 600. The grid takes the height
left. The page itself never scrolls. The grid, overflowing ribbon commands, and the sheet tab
list scroll independently within the editor.

### SHEETS-CHROME-002: The header

The header has, from the left: a link named "Back to the workspace", in the place and the
48px square of Excel's app launcher (with its hover), showing the app's logo (logo A, as on the
workspace page), an image named "Usual Office", which opens the workspace; the text box "File
name" and the local save status
(`role="status"`): Saving…, Saved to this device, or Not saved, for screen readers only, as in
Documents, until a save fails, when "Not saved" shows in red.

### SHEETS-CHROME-003: The toolbar

The Home command groups expose the existing Formatting toolbar controls. The command tabs
switch groups without changing the active selection. A command remains reachable when the
ribbon is narrow. See SHEETS-RIBBON-001 and SHEETS-RIBBON-002.

### SHEETS-CHROME-004: Collapsing the ribbon

The tab row ends, as in Documents, with the mode menu ("Editing", or "Viewing"), the button
"Comments", which opens or closes the Comments pane, and a chevron, "Collapse the ribbon" or
"Expand the ribbon" (key tip ZR). Collapsed, the command row is hidden until a tab is chosen or the
chevron is used, and the formula bar and the grid move up by its height. Reopening a workbook
starts with the ribbon shown and Home chosen, Editing.

Viewing changes nothing in the workbook: typing, the formula bar, undo, the menus and every
ribbon command leave it as it was, and the ribbon's commands are shown off.

### SHEETS-CHROME-005: The formula bar

Below the command groups (under the command tabs when the groups are hidden), from the left: a text box named
"Name box" holding the selected cell's address (as `A1`), the button "Insert function" (fx), and
the text box "Cell input", which holds what the selected cell was given (as before), and takes the rest of the row.
When the selected cell changes, the name box holds the new one's address. What typing in the name box does is
`spec/sheets/grid.md`'s, not this change's.

### SHEETS-CHROME-006: The bottom bar

The 32px workbook status bar has the shared tabs at its left (DOCS-BOOK-004), each tab's
icon and name centred on one line with the same spacing for documents and sheets. Tabs that do
not fit scroll sideways (a mouse wheel scrolls them); there are no arrow buttons, and the list
button reaches every tab. On the right a sheet shows the selection summary (Average, Count and
Sum), Workbook Statistics, the zoom and Full Screen (SHEETS-CHROME-010). It shows no cell mode,
no circular-reference warning and no Customize Status Bar menu: the user decided on these
departures from Excel. Switching to a document keeps the title bar and status bar in place.

### SHEETS-CHROME-007: The cells' text

The grid and its row and column headers use Calibri (Carlito where Calibri is not installed).
Cells show their text at 11 points
(14⅔ CSS pixels), as the Font box ("Calibri (Body)") and the Font Size box say.

### SHEETS-CHROME-008: Help and keyboard shortcuts

The Help tab offers Help, Keyboard Shortcuts, Function List, What's New, and About. Function
List opens Insert Function. Ctrl+/ (Command+/ on a Mac) opens the searchable Keyboard Shortcuts
dialog with categories and browser overrides.

### SHEETS-CHROME-009: Complete command search

Search includes actions in nested ribbon menus and shows their paths. It lists unavailable
commands with their disabled state so the user can discover where those commands are found.

### SHEETS-CHROME-010: Full Screen

The status bar's Full Screen button and View › Full Screen work as a document's Focus
(DOCS-TAB-008), and share its state, which belongs to the workbook: the header, ribbon, formula
bar, task panes and status bar are hidden, and the column headers, row headers and cells fill
the window. A ✕ named "Exit Full Screen" sits at the top right, as Focus's does. The cells keep
working: selecting, editing, scrolling and their keys. The ✕, or Escape when it has no edit,
menu, dialog or copied range to cancel first, brings the rest back with the keyboard in the
cells. Another workbook opens without it. The user chose this over the browser's full screen.
