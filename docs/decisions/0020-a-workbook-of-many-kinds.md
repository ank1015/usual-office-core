# 0020: A workbook holds tabs of many kinds

**Decided.** The workbook is the one kind of file. Its tabs, in the one order the tab bar shows,
are each of a kind: `sheet` (a grid of cells, the only kind so far), and later others, such as
an HTML page of its own, a document and a deck of slides. They are one file: one room, one
history, one set of people and agents who can open it, one MCP connection for all of it.

- **Every tab is a sheet of a kind, as Excel's chart sheets are sheets.** In the engine each tab
  is a `Sheet` in `Workbook.sheets`, with its `kind` (`SheetKind`), and `Workbook.sheets()` gives
  it (`SheetInfo.kind`). Tabs of every kind share one order and one set of names (unique without
  case, at most 31 characters), and the same operations add a copy of, rename, colour, hide, move
  and remove any of them.
- **A tab of another kind has no cells.** Its grid stays empty: operations on cells, rows,
  columns and what sits on them refuse it, and a formula that names it gives `#REF!`. Its own
  content is kept with it, as part of its kind.
- **A tab of another kind is added by an operation of its own** (`addTab`, with the kind),
  coming with the first such kind. `addSheet` still adds a grid, as every stored change says.
- **The file says a tab's kind only when it is not a grid.** That comes, at a new file version,
  with the first other kind. A file of only grids is written as now, so the apps of today still
  open it.
- **A tab reads another by its ID**, never by its place or its name: a binding names the tab's ID
  and a range in it, and moves with rows and columns inserted there, as a component's bindings do
  now. Renaming or moving the tab keeps it.
- **Who is where** (presence, decision 0018) names the tab, of whatever kind, by its ID; only a
  grid has cells to select.
- **Saved as .xlsx, a workbook holds its grids only.** Each other kind is exported by itself
  (a document as .docx, slides as .pptx, either as a PDF). Saving as .xlsx says what it leaves out.
- **Agents see every tab.** `list_sheets` lists every tab, with its kind. The tools for cells refuse
  a tab with none, and each kind adds the tools to read it.
- **In the app**, what is the file's belongs to the workbook: its name, saving, sharing, versions,
  presence, the panes and the tab bar. The ribbon, formula bar, grid and status bar are the
  `sheet` kind's, shown while a grid's tab is the one open. Each kind brings its own.

**Why.** Work that belongs together (the numbers, the write-up of them, the slides showing them)
then stays together, for people and for the agents working with them, and each part can read the
others, live. Every part of the engine already finds a tab by its place in `Workbook.sheets` or by
its ID: formulas, names, validation, pivot tables, the change history and the moving of changes
past each other (decision 0011). One list of tabs keeps all of that right as it is; a second
list beside it would give every one of those places two orders to keep apart. Excel does the
same: a chart sheet is a sheet of another kind.

**Not chosen.**

- Documents and slides as files of their own: they could not read a workbook's cells live, and
  each would be a room, a history and a share of its own.
- A list of tabs beside the list of sheets: two orders, and a place in one is not a place in the
  other, where formulas and transforms count places.
- Writing every tab's kind in the file now: a new file version for a field with one value, and
  files the apps of today would refuse.
- The kind added to `addSheet`: every change stored says `addSheet` without one, and an
  operation of its own lets an app that does not know a kind see a change it can't apply,
  and reload to update.

**What it means.** A grid's code may keep assuming cells: a tab of another kind is refused at the
door, by one check, when there is one. Each new kind comes with its decision, its operations, its
file version, its tab's editor in the app, its MCP tools and its export.
