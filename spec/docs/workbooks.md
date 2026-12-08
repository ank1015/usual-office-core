# Workbooks

A workbook is the file people make, open, name and delete: one or more document, sheet or canvas tabs, in one order
(decision 0033). Data links work within one workbook (`spec/links/links.md`).

## The workbook

### DOCS-BOOK-001: A workbook and its documents

A workbook has a name and one or more tabs, each with a name of its own. Tab names in a
workbook are not empty and differ from each other, ignoring case. A new workbook is named
"Untitled workbook" and has one empty document, "Document 1". A document added to a workbook is
named "Document N", with the smallest N not used in it.

A new sheet is named "SheetN", using the smallest positive N available among all tabs.
Sheet names also follow SHEETS-TABS-004. A new canvas is named "Canvas N", with the smallest N
no tab has, ignoring case (CANVAS-IO-001).

Documents saved before workbooks (records with no workbook) are not listed or opened.

### DOCS-BOOK-002: Its address

`#/book/<workbook>/<tab>` shows the document, sheet or canvas named by its tab record ID. A document
address can add `?at=<anchor>` to select an anchor (LINK-UI-001), and a canvas address a page or
frame (CANVAS-IO-002). `#/book/<workbook>` opens
the tab last shown in that workbook, or its first visible tab. Opening an address for a missing workbook or tab goes to Home.

### DOCS-BOOK-003: Saved, each document by itself

Typing changes only the document being edited: each edit, undo and redo is committed to the
workbook's log as it is made, and the document folded into its record after paint and when
leaving it, hiding the page or choosing Save (CHANGE-LOG-002, CHANGE-LOG-006). Each document
keeps its own undo, comments and Show Changes. Another browser tab showing the same document
applies the edits made here as they are accepted, and edits of different paragraphs are both
kept (CHANGE-LOG-004). Another browser tab that
adds, renames, moves or deletes a document of the same workbook updates the tabs here. A tab
showing a document deleted elsewhere shows the workbook's first remaining document, or Home when
none is left.

The version 1 `documents` store in `usual-office-documents` holds every kind. An absent
`kind` means a document. Each sheet tab has `kind: "sheet"`, its engine sheet ID in `sheet`,
an empty `content`, and the same name, order and optional group fields as a document.
One hidden `kind: "sheets"` record holds the native JSON for all grids. The first sheet creates
it and deleting the last sheet removes it. The workbook's book model is the hidden
`<workbook>/book` record, and its changes the hidden `<workbook>/log/<revision>` records
(spec/changes "The log"). A canvas tab has `kind: "canvas"`, its native canvas file as
`content` and its assets' bytes in the workbook's asset store (CANVAS-IO-001, CHANGE-ASSET-003). Only tab records appear in Home, File's tab counts,
tab menus and routes.

Adding, renaming, duplicating, moving or removing a sheet is one change of the book and the
grids (CHANGE-BOOK-004), whichever editor is showing. Sheet order and names in the engine match
the shared tabs. Changes to groups keep that order too. Each grid edit is committed to the
workbook's log as it is made, and folded into the grids' record after paint and when leaving,
hiding the page or choosing Save (CHANGE-LOG-006). Other browser tabs apply the changes to
cells and tabs as they are accepted (CHANGE-LOG-004). The open workbook keeps one spreadsheet handle
and one grid edit history across sheets and visits to documents. File › Version History on a sheet
shows earlier local grid snapshots. The grids record keeps the version before the first edit,
then at five-minute intervals while editing, on request and before restore. An earlier version
can be viewed read-only, downloaded or restored as one undoable grid edit.

## The status bar's tabs

### DOCS-BOOK-004: The document tabs

The status bar is 32 px tall. At its left, in order:

- **The list button** (a list icon). While the tabs show, it is "Hide Document Tabs": clicking it
  folds the tabs away. While they are hidden it is **All Documents**: a menu of the workbook's
  visible documents, sheets and canvases in tab order, the one showing checked (choosing one shows it), then "New", a submenu
  with Add Document's items, and "Expand Tabs", which brings the tabs back. Add Document
  is hidden with the tabs. Hidden or not holds for every workbook until the page reloads.
- **The tabs**, one per visible ungrouped tab or group, in order, as a `tablist`. The selected tab shows the open document or sheet. It is white, its name in the accent colour with a bar under it, as Excel's current sheet. Clicking a
  tab selects it at once and shows its document or sheet as soon as it is ready. Arrow keys move between tabs and Enter or Space shows one. Tabs that do not
  fit scroll sideways. Ctrl+Option+→ and Ctrl+Option+← (Ctrl+Alt+→ and ← on Windows and Linux)
  show the next and previous visible tab from anywhere in the editor. At the first or last tab
  they do nothing. Option or Alt with an arrow keeps moving by word.
- **Add Document** (+): a menu of "New Document", which adds a document after the last tab and
  shows it, "New Sheet", which adds and shows a sheet after the last tab, "New Canvas" (CANVAS-IO-001), "Upload From Device…" (DOCS-BOOK-006) and "New Group…" (DOCS-BOOK-008).

Ctrl+PageUp and Ctrl+PageDown also move through visible tabs.

For a sheet the right side shows selection statistics and zoom; for a canvas, its zoom and Full
Screen (CANVAS-STAGE-001). For a document it shows "Page N of M" and the word count (DOCS-TAB-003), then the zoom
and Focus.

Switching tabs keeps the title bar and status bar mounted. Documents share their Word ribbon, and sheets share their Excel ribbon and formula bar. When switching between documents the current pages stay visible
until the new document is ready. Ribbon tab and collapse state, editing mode, markup and its
filters, zoom and fit, ruler, formatting marks, separate pages, Immersive Reader, Focus and the
open task pane belong to the workbook. The pane shows the newly selected document. Selection,
Find, active comments and revisions, and drafts start fresh. Opening a workbook from Home or
switching to another workbook starts with the default view.

### DOCS-BOOK-005: Renaming, moving and removing a document

A tab's right-click menu has Rename, Duplicate, Move Left, Move Right, Tab Color ›, Move to
Group › (DOCS-BOOK-008) and Delete, with icons. Tab Color offers the theme and standard colours and
No Color, as a sheet's does; the colour is kept with the document and is not undone by its Undo.
A coloured tab, document or sheet, chosen or not, is a light wash of its colour (from 35% at the
top to 12% at the bottom, over white) with dark text; the chosen tab keeps its underline and weight. Rename edits the tab's name in place (a document in a
group is renamed in a dialog): Enter keeps it, Escape or leaving an empty name keeps the old one,
and a name another tab already has is refused with "There is already a document named X."
Double-clicking a document tab selects it. Double-clicking a sheet tab edits its name. Duplicate adds a copy named "X (2)" (the smallest free number) right after it.
Dragging a tab moves it. Delete asks first, naming the tab. The workbook must keep at least one tab. Each of these changes the workbook at once and is not undone by the
document's Undo.

A canvas tab's menu is a document's. The sheet menu also offers Tab Color, Hide, and Unhide… for hidden sheets. Delete asks for
confirmation. Hiding the last visible grid is refused. Groups can contain every kind.

### DOCS-BOOK-006: A document from this device

Add Document › "Upload From Device…" opens the file picker for a Word file (.docx). The chosen file is added
as a document named after the file without its extension (made unique as in DOCS-BOOK-001), and
shown. What was left out is reported as when opening a Word file (DOCS-FILE-011).

### DOCS-BOOK-008: Groups

Documents, sheets and canvases can be put in groups. Each tab is in at most one group and groups do not nest. A group
has a name, not empty and unlike the workbook's other groups, ignoring case. It exists while it
has documents: removing, moving out or deleting its last document removes it. A group's documents
are next to each other in the tab order, and the group sits where its first document is.

- **In the tab bar**, a group is one tab with a folder icon, its name and a down arrow. While one of
  its documents shows, the group's tab is the selected one and shows that document's name, still
  with the folder icon. Clicking it
  opens a menu of its documents, the one showing checked, then Rename Group… and Ungroup. Its
  right-click menu has Rename Group… and Ungroup, after the showing document's own commands
  (DOCS-BOOK-005) when one of its documents shows.
- **New Group…** in Add Document's menu opens a dialog: the group's name ("Group N", the smallest N
  not used) and a checklist of the workbook's documents, each in a group naming it. OK makes the group
  of the ticked documents, which leave their old groups, and shows its first. It needs a name and
  a ticked document.
- **Move to Group ›** in a document's right-click menu lists the workbook's other groups and New
  Group… (the dialog, with this document ticked). Moving a document into a group puts it after the
  group's last document. **Remove from Group** puts it right after the group.
- **Dragging** a document's tab onto a group's tab moves it into the group. Dragging a group's tab
  onto another tab moves the whole group there. Dragging a tab onto another tab moves it there.
- **Move Left and Move Right** move a document within its group, and move a document that is not
  in one past a whole group.
- **With the tabs hidden**, All Documents lists each group as an item with a folder icon whose
  submenu lists its documents.
- Arrow keys in the tab bar move between tabs, a group's tab being one; Enter, Space or ↓ on it
  opens its menu. Ctrl+Option+→ and ← (DOCS-BOOK-004) go through every visible document and sheet in tab order,
  those in groups included.
- Duplicating a document keeps the copy in the same group. Groups are kept by Create a Copy.

## What belongs to the workbook

### DOCS-BOOK-007: Title, File menu and Home

The File menu is the workbook's, the same whichever tab shows. Only Export's first item, Print,
Version History and Options › AutoCorrect follow the kind of tab showing.

- The title bar shows the workbook's name; editing it renames the workbook.
- File › New › "Blank workbook" makes a new workbook (DOCS-BOOK-001) and shows it. Budget and
  To-do list each make a workbook with Document 1 and a filled-in sheet. The sheet opens first.
  After them, "New Document", "New Sheet" and "New Canvas" add a tab to this workbook and show it,
  as the tab bar's Add Document items do.
- File › Open lists recently opened workbooks; "Open files from this device" opens a Word file as a
  new workbook named after the file, holding one document of the same name, an Excel file as
  SHEETS-XLSX-005 says, or a workbook file (DOCS-BOOK-010).
- File › Create a Copy › "Create a copy on this device" copies the whole workbook as "Copy of X",
  with every sheet, canvas, group, document and its links (their `file` becomes the copy's ID). "Download a
  copy" downloads the whole workbook as a workbook file (DOCS-BOOK-010).
- File › Export › "This Document", "This Sheet" or "This Canvas", named for the tab showing, lists
  that tab's formats: a document's Word, PDF, Markdown and Plain Text, a sheet's Excel (every
  sheet, SHEETS-XLSX-005), CSV and PDF, a canvas's PNG, JPEG, SVG, PDF and HTML (CANVAS-IO-003),
  then for each the tab alone as a workbook file (DOCS-BOOK-010). "Choose Tabs…" exports several tabs (DOCS-BOOK-009).
- File › Print prints the tab showing. File › Version History is a sheet's (DOCS-BOOK-003), or on a
  canvas the selected frame's (CANVAS-STAGE-032).
- File › Rename renames the workbook. File › Delete deletes the workbook and all its records,
  after a confirmation that counts its documents, sheets and canvases.
- File › Info shows the workbook's name, location, its document, sheet and canvas counts, its size (all of
  them), created and modified.
- Home lists workbooks, each with its name and when it was last opened, and opens one at the
  tab last shown in it. Its Rename renames the workbook, its Delete deletes it as File ›
  Delete does, and its Download downloads the workbook file as "Download a copy" does. Import
  opens a file as File › Open does.

### DOCS-BOOK-009: Exporting chosen tabs

File › Export › "Choose Tabs…" opens the Export dialog. It lists the workbook's tabs in tab
order, hidden ones too, each with a checkbox, its icon and its name; a group shows as a row with
its own checkbox above its tabs, indented, and ticking it ticks them all (partly ticked shows
as mixed). The tab showing starts ticked. Under the list, "Save as" offers only the formats that
hold every ticked tab, in one file:

| Ticked         | Formats                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Sheets only    | Excel Workbook (.xlsx), PDF (.pdf); CSV UTF-8 (.csv) when one sheet is ticked                    |
| Documents only | PDF (.pdf), Markdown (.md), Plain Text (.txt); Word Document (.docx) when one document is ticked |
| Canvases only  | PDF (.pdf) (CANVAS-IO-010)                                                                       |
| Several kinds  | PDF (.pdf)                                                                                       |

Usual Office Workbook (.uoffice) is offered last whatever is ticked (DOCS-BOOK-010).

The first format offered is chosen. Export, the dialog's default button, is unavailable while
nothing is ticked. The file is named after the workbook, or after the tab when one tab is
ticked.

- **Excel** holds the ticked sheets, in tab order, hidden ones kept hidden. A ticked sheet's
  formula whose result or formula changes when the sheets left out are removed (it reads them,
  directly, through a defined name or through INDIRECT) is saved as its value, spilled results
  too, keeping the cell's format. The dialog counts those cells under the formats before
  Export: "N cells use sheets left out and are saved as values." A chart loses the series whose
  data is on a sheet left out. When every ticked sheet is hidden, the first is shown.
- **Usual Office Workbook** writes a workbook file holding only the ticked tabs, in tab order,
  with their groups and colours. Its sheets are kept as Excel keeps them: a formula reading a
  sheet left out is saved as its value, and the dialog counts those cells in the same words.
  A link to a tab left out keeps its last value and, opened, says its source is not in this
  workbook.
- **Markdown and Plain Text** write the ticked documents in tab order, each under its name: a
  level-one heading in Markdown, a line of its own in plain text, with a blank line between
  documents. With one document ticked the name is left out, as This Document › Markdown writes it.
- **PDF** shows a print preview of every ticked tab in tab order, each document and each sheet with
  its own page setup, each canvas's frames on pages of their own sizes (CANVAS-IO-010), the pages of all of them in one
  print. Print hands them to the browser's print, where "Save as PDF" saves one file. Documents
  are laid out by showing each ticked document in turn, under a "Preparing pages…" notice, then
  the tab that was showing comes back; Escape stops it.

### DOCS-BOOK-010: The workbook file

A workbook file (`.uoffice`) holds a workbook, or some of its tabs, as UTF-8 JSON:
`{ "format": "usual-office-workbook", "version": 1, "id", "name", "tabs": [...], "sheets" }`,
`id` being the workbook's ID, as its links name it.
`tabs` lists its tabs in tab order: `{ "kind": "document" | "sheet" | "canvas", "id", "name" }` with
`group` (`{ id, name }`), `color` and `hidden` when set, a document's engine JSON as `content`,
a sheet's engine sheet ID as `sheet` and a canvas's native file as `canvas` (CANVAS-IO-011). `sheets` is the native grids JSON of those sheets, or
null when there is no sheet. "Download a copy" and Home's Download write every tab; Export ›
This Document, This Sheet or This Canvas › "Download as Usual Office Workbook (.uoffice)" writes the tab
showing, named after it, and Choose Tabs… the ticked tabs (DOCS-BOOK-009). Show Changes history, sheet versions and the last-opened times are not
kept.

Opening one makes a new workbook named as the file says, with the same tabs, order, groups,
colours and hidden tabs, and shows its first visible tab. Links between its tabs keep working:
their `file` becomes the new workbook's ID and `part` the new tab's ID, as Create a Copy does. A
file whose `format` or `version` is not these is refused with "This file isn't a Usual Office
workbook." and nothing is made.
