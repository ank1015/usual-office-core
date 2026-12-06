# Sheets in the workbook tab bar

### SHEETS-TABS-001: The tabs

Documents and visible sheets share the Documents tab list in the status bar (DOCS-BOOK-004).
Each sheet has a grid icon. The open tab is selected. Groups can include both kinds.

### SHEETS-TABS-002: Adding a sheet

Add Document › New Sheet adds a grid after the last tab and opens it. Its name is SheetN,
with the smallest positive N unused by any tab, ignoring case.

### SHEETS-TABS-003: Opening a sheet

Clicking a sheet opens its grid with A1 selected and the keyboard on its cells. The open
workbook keeps the grid model across tab switches. Ctrl+Option+Left and Right and
Ctrl+PageUp and PageDown move through the workbook's visible tabs.

### SHEETS-TABS-004: Renaming a sheet

Rename in the tab menu or double-click the sheet tab. Enter accepts its name and Escape
cancels. All tab names differ ignoring case. A sheet name has one to 31 characters, excludes
`[ ] : * ? / \` and cannot start or end with an apostrophe. Renaming updates formulas.

The tab menu duplicates, moves, groups or deletes a sheet as in DOCS-BOOK-005. It also
sets Tab Color, hides a sheet, or opens Unhide… to select one or more hidden sheets. The selected sheets show checkmarks. Manage Protection, Copy Link To This Sheet, and Show Changes act on that sheet. Delete asks first.

### SHEETS-TABS-005: Kept

Reload reopens the tab in the address. Grid contents and tab operations are saved as in
DOCS-BOOK-003. Copying or deleting a workbook includes its sheets.
