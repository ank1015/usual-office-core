# Pages: HTML artifacts

A workbook's tabs are of kinds (`docs/decisions/0020-a-workbook-of-many-kinds.md`): sheets, and
HTML artifacts, called pages here: a web page of the workbook's own, HTML with its styles and
scripts, shown across the whole editor in place of the grid. A page has no cells: what it shows
of the workbook it reads from sheets (`docs/decisions/0021-html-pages.md`). This is the first of
three steps: editing a page as it is shown, and a page changing cells, come with the next.

Stored data: file format

### PAGES-TAB-001: Adding a page

"Add", after the tabs, opens a menu named "Add" with "Sheet", "HTML artifact" and "Document" (DOCS-TAB-001), each with its
kind's icon. "Sheet" adds a sheet (SHEETS-TABS-002). "HTML artifact" adds a page after the last
tab, named `Page<N>` with the smallest N no tab's name has (compared without case), and opens
it. A page's tab is named as a sheet's is, and shows a page's icon before its name, where a sheet's
shows a grid. A page is
renamed, moved, coloured, hidden, copied and deleted as a sheet is, from its tab.

### PAGES-TAB-002: An empty page

A new page is empty: its tab shows "This page is empty." and a button "Edit HTML", which opens
its code (PAGES-TAB-004).

### PAGES-TAB-003: A page's ribbon

While a page is open, the ribbon has File, then the tabs "Home", "Insert", "Design", "Code",
"View" and "Review" (tab list "Workbook commands"), "Home" chosen (or, coming from a sheet, the
tab of the name chosen there: Insert, Review):

- Home: "Edit Page" (Edit mode, decision 0022), "Delete Element", "Undo" and "Redo" (as a
  sheet's Home has them), then the selected element's font, size, Bold, Italic, Underline,
  Fill Color and Text Color, its alignment, Padding and Corners.
- Insert: a heading, text, a button, an image, a section, a divider, and a value or a table from
  a sheet.
- Design: the page's background colour, text colour, font and width.
- Code: "Edit HTML" (pressed while its code is open; pressing it again closes it) and "Reload
  Page" (the page starts again, its scripts with it).
- View: "Desktop", "Tablet" and "Phone", one pressed (Desktop as a workbook opens): the page is
  shown as wide as the tab, 768 pixels or 390 pixels wide, centred; and "Full Screen"
  (PAGES-TAB-008).
- Review: "Changes and History", with "Show Changes" and "Version History", as a sheet's.

Ctrl+Z and Ctrl+Y (⌘ on a Mac) undo and redo on a page's tab, but in its code.

### PAGES-TAB-004: Its code

"Edit HTML" opens a pane named "Code" beside the page, with a text box named "Page HTML" holding
the page's HTML, and "Revert" and "Apply", enabled once it is edited. "Apply" (or Ctrl+Enter in
the box) makes what is in the box the page's HTML, as one change: undone as one, shown at once.
"Revert" puts the box back as the page is. "Close code" closes the pane.

### PAGES-TAB-005: Showing a page

A page runs in a frame of its own, named by the page's name, as a browser runs a page: its styles
and its scripts. It reaches only the sites its workbook allows (`spec/pages/network.md`): with
none, what is not in its HTML does not load.

### PAGES-TAB-006: What a page reads

A page reads the workbook's sheets, as they are now, and again each time they change:

- In its scripts, `workbook` (decision 0027; `PageWorkbook` in `packages/sdk/api.d.ts`):
  `workbook.range("Data!A1:C9")`, `workbook.sheet(name).range(address)`, `usedRange`, and
  `table(name)` give handles whose `values`, `formulas`, `text`, `address` (and a table's `rows`,
  objects by header, and `headers`) are promises of what the sheets hold now;
  `workbook.onChange(fn)` calls `fn` after each change to the workbook, and gives a function that
  stops it. A sheet or table that is not there is refused, naming those that are.
- Pages written before keep `window.usual`: `getCell(address)` and `getRange(address)` (an address naming
  its sheet, `Sheet1!B2`) give a promise of the cells (rows of
  `{ address, input, display, value }`); `onChange(fn)` calls `fn` now and after each change to
  what it reads. An address that names no sheet is refused.
- A page has no bindings and no `data-bind` (decision 0026): what it shows of a cell, its
  scripts read by the cell's address. `usual.getBinding` and `usual.meta` are not there.

### PAGES-TAB-007: Kept

A page is kept with the workbook: reopened, the workbook has it, as it was.

### PAGES-TAB-008: Full screen

View's "Full Screen" shows the page alone over the whole browser window, at the width chosen: no
top bar, ribbon, tab bar or status bar. It is not the browser's full screen (the status bar's
button is). A button named "Exit full screen" at the window's top right, or Escape (in the page
too), shows the editor again. The page is not started again either way: what its scripts did
stays.
