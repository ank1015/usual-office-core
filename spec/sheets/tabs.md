# Sheets: tabs

A workbook has sheets; a spreadsheet's editor shows one at a time. Tabs below the grid list
them, open them, add them and rename them. The mock is `spec/mocks/sheet-tabs.html`; where the
tabs and "Add" sit in the bottom bar is `spec/mocks/sheet-editor.html`'s.

Not asked for here: removing sheets, moving them, colouring tabs.

### SHEETS-TABS-001: The tabs

Below the grid, a tab list named "Sheets" has a tab for each of the workbook's sheets, in their
order, named by the sheet's name. The tab of the open sheet is selected. A new spreadsheet has
one tab, "Sheet1", selected.

### SHEETS-TABS-002: Adding a sheet

A button named "Add", after the tabs (`spec/sheets/chrome.md`, SHEETS-CHROME-006), opens a menu
named "Add" with "Sheet" and "HTML artifact" (`spec/pages/pages.md`, PAGES-TAB-001). "Sheet" adds
a sheet after the last one, named `Sheet<N>` with the smallest N, from 1, that no sheet's name
has (names are compared without case), and opens it. Each tab shows the icon of its kind before
its name: a grid for a sheet.

### SHEETS-TABS-003: Opening a sheet

Clicking a tab opens its sheet: the grid shows that sheet's cells, and no other's. The keyboard goes
to its cells. The first time a sheet opens, A1 is selected.

### SHEETS-TABS-004: Renaming a sheet

Double-clicking a tab renames its sheet. The tab becomes a text box named "Sheet name", holding
the name, all of it selected. Enter keeps what was typed; Escape, or leaving the text box with
nothing changed, keeps the name it had.

A name the workbook refuses (empty, one another sheet has, longer than 31 characters, with one
of `[ ] : * ? / \`, starting or ending with an apostrophe) is not kept: the tab keeps the name it
had, and why the name was refused is shown as an alert.

### SHEETS-TABS-005: Kept

Sheets, their names and their cells are saved as any other change is. When a spreadsheet is
opened again, it has the same tabs, and its first sheet is open.

### SHEETS-TABS-006: Returning to a tab

While the workbook is open, returning to a sheet or document restores its scroll position and
selection. The four most recently shown HTML pages keep their scroll, scripts and controls as
they were. Showing a fifth drops the least recently shown page, which starts again on its next
visit. Changes to a kept page and its workbook reach it as they do while it is shown.
Only the open tab takes the keyboard, is read by a screen reader or appears in print.
