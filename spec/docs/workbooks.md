# Workbooks

A workbook is the file people make, open, name and delete: one or more documents, in an order
(decision 0033). Data links work within one workbook (`spec/links/links.md`).

## The workbook

### DOCS-BOOK-001: A workbook and its documents

A workbook has a name and one or more documents, each with a name of its own. Document names in a
workbook are not empty and differ from each other, ignoring case. A new workbook is named
"Untitled workbook" and has one empty document, "Document 1". A document added to a workbook is
named "Document N", with the smallest N not used in it.

Documents saved before workbooks (records with no workbook) are not listed or opened.

### DOCS-BOOK-002: Its address

`#/book/<workbook>/<document>` shows a document of a workbook, and `?at=<anchor>` selects an anchor
in it (LINK-UI-001). `#/book/<workbook>` shows the document last shown in that workbook, or its
first. An address naming
a workbook or document that does not exist goes to Home.

### DOCS-BOOK-003: Saved, each document by itself

Typing saves only the document being edited. Each document keeps its own undo, comments and Show
Changes. Switching to another document saves the one being left first. Another browser tab that
adds, renames, moves or deletes a document of the same workbook updates the tabs here. A tab
showing a document deleted elsewhere shows the workbook's first remaining document, or Home when
none is left.

## The status bar's documents

### DOCS-BOOK-004: The document tabs

The status bar is 32 px tall. At its left, in order:

- **The list button** (a list icon). While the tabs show, it is "Hide Document Tabs": clicking it
  folds the tabs away. While they are hidden it is **All Documents**: a menu of the workbook's
  documents in tab order, the one showing checked (choosing one shows it), then "New", a submenu
  with Add Document's items, and "Expand Tabs", which brings the tabs back. Add Document
  is hidden with the tabs. Hidden or not holds for every workbook until the page reloads.
- **The tabs**, one per document, in order, as a `tablist`. The document showing is the selected
  tab: white, its name in the accent colour with a bar under it, as Excel's current sheet. Clicking a
  tab selects it at once and shows its document as soon as it is ready. Arrow keys move between tabs and Enter or Space shows one. Tabs that do not
  fit scroll sideways. Ctrl+Option+→ and Ctrl+Option+← (Ctrl+Alt+→ and ← on Windows and Linux)
  show the next and previous document, from anywhere in the editor; at the first or last document
  they do nothing. Option or Alt with an arrow keeps moving by word.
- **Add Document** (+): a menu of "New Document", which adds a document after the last tab and
  shows it, "Upload From Device…" (DOCS-BOOK-006) and "New Group…" (DOCS-BOOK-008).

At its right, as before workbooks: "Page N of M" and the word count (DOCS-TAB-003), then the zoom
and Focus.

Switching tabs keeps the title bar, ribbon and status bar mounted. The current pages stay visible
until the new document is ready. Ribbon tab and collapse state, editing mode, markup and its
filters, zoom and fit, ruler, formatting marks, separate pages, Immersive Reader, Focus and the
open task pane belong to the workbook. The pane shows the newly selected document. Selection,
Find, active comments and revisions, and drafts start fresh. Opening a workbook from Home or
switching to another workbook starts with the default view.

### DOCS-BOOK-005: Renaming, moving and removing a document

A tab's right-click menu has Rename, Duplicate, Move Left, Move Right, Move to Group ›
(DOCS-BOOK-008) and Delete, with icons. Rename edits the tab's name in place (a document in a
group is renamed in a dialog): Enter keeps it, Escape or leaving an empty name keeps the old one,
and a name another document already has is refused with "There is already a document named X."
Double-clicking a tab does nothing more than clicking it. Duplicate adds a copy named "X (2)" (the smallest free number) right after it.
Dragging a tab moves it. Delete asks first, naming the document; it is not offered when the
workbook has one document. Each of these changes the workbook at once and is not undone by the
document's Undo.

### DOCS-BOOK-006: A document from this device

Add Document › "Upload From Device…" opens the file picker for a Word file (.docx). The chosen file is added
as a document named after the file without its extension (made unique as in DOCS-BOOK-001), and
shown. What was left out is reported as when opening a Word file (DOCS-FILE-011).

### DOCS-BOOK-008: Groups

Documents can be put in groups. A document is in at most one group and groups do not nest. A group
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
  opens its menu. Ctrl+Option+→ and ← (DOCS-BOOK-004) go through every document in tab order,
  those in groups included.
- Duplicating a document keeps the copy in the same group. Groups are kept by Create a Copy.

## What belongs to the workbook

### DOCS-BOOK-007: Title, File menu and Home

- The title bar shows the workbook's name; editing it renames the workbook.
- File › New › "Blank workbook" makes a new workbook (DOCS-BOOK-001) and shows it.
- File › Open lists recently opened workbooks; "Open files from this device" opens a Word file as a
  new workbook named after the file, holding one document of the same name.
- File › Create a Copy › "Create a copy on this device" copies the whole workbook as "Copy of X",
  with every document and its links (their `file` becomes the copy's ID). "Download a copy"
  downloads the document showing as a Word file.
- File › Rename renames the workbook. File › Delete deletes the workbook and all its documents,
  after a confirmation that says how many documents it holds.
- File › Info shows the workbook's name, location, its number of documents, its size (all of
  them), created and modified.
- Export and Print are the document showing's, under its own name.
- Home lists workbooks, each with its name and when it was last opened, and opens one at the
  document last shown in it. Its Rename renames the workbook, its Delete deletes it as File ›
  Delete does, and its Download downloads the workbook's documents as Word files, one file each
  (a submenu of them when there are several). Import opens a Word file as File › Open does.
