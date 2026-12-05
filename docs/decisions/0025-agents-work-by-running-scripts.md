# 0025: Agents work by running scripts; a script opens workbooks, changes their tabs and pages

This replaces how agents work in files (the MCP tools of 0014: one tool per thing to read or
change, and `apply_operations`). Designed a part at a time in
[the plan](../plans/agent-scripts.md); these are the first parts: how a script reaches its files,
their tabs, and pages.

**Decided.**

- **An agent runs a script.** The MCP's main tool, `run`, takes JavaScript that works through a
  typed API, and gives back what the script returns and logs. One script does what took many tool
  calls, and reads, filters and adds up in the script, so that only its answer reaches the
  agent.
- **A script reaches files through `workbooks`**, with four functions:
  - `workbooks.list({ query? })`: the files the agent may open, most recently changed first,
    those matching the query if one is given. Each with its ID, name, when it last changed, its
    tabs (name and kind), and whether the agent may edit it or only view it.
  - `workbooks.open(idOrLink)`: a workbook, by its ID or its link (usualoffice.com/#/sheet/…).
  - `workbooks.create({ name })`: a new workbook, the same object `open` gives, to fill in the
    same script.
  - `workbooks.duplicate(idOrLink, { name })`: a copy, opened, so that work is done on the copy.
- **Only opening waits.** `open`, `create` and `duplicate` load the whole file into the script's
  own engine (the wasm one). After that, reads are at once (no `await`), and changes are kept
  and sent to the file's room as one change when the script ends: one step to undo, one entry in
  the history, seen by others at once. One made in the file while the script ran is moved past
  (0011). A script that throws sends nothing: its files are as they were.
- **A script may open more than one workbook.** Each one's change is sent on its own, so one may
  be made and another refused; the result says which.
- **An agent link (0014) reaches its one file:** `list` gives that file, and `create` and
  `duplicate` are refused.
- **A workbook's tabs**, of every kind (0020), are read at once: `wb.tabs` (in order: each one's
  ID, name, kind, whether it is hidden, its colour), `wb.tab(nameOrId)` any kind, and
  `wb.sheet(…)` and `wb.page(…)`, which give a Sheet or a Page and throw for a tab of another
  kind. A tab's name is unique in its workbook, so a tab is found by its name too.
- **Tabs are added by their kind**, `wb.addSheet(name, { at? })` and
  `wb.addPage(name, { html?, at? })`, and changed by their methods: `rename`,
  `duplicate({ name?, at? })`, `delete`, `move(index)`, `hide`, `show`, `setColor`, and
  `copyTo(otherWorkbook, { name?, at? })`.
- **A change says what it broke.** Deleting a tab that formulas name gives back the formulas
  that now show `#REF!` (renaming one changes them, as in the app). Each change made in a script
  tells the agent what it broke, there and then.
- **A page is written as text**: `page.html`, `page.setHtml(html)`, and
  `page.editHtml(oldText, newText)`, which changes one exact piece and is refused when the
  piece is not there, or is there twice. Each gives back what is wrong that is seen without
  running the page (sites the workbook does not allow). The engine's element operations stay,
  for Edit mode and for what a script's write is made as: it is compared with the page as it
  was, so that it merges with a person's edit, and the elements keep their IDs (and comments).
  The IDs are not in `page.html`.
- **Comments are one API on sheets and pages**: `comments` gives threads, each with where it is
  (a cell, or an element's start tag and text), whether resolved, and its messages; a thread is
  replied to and resolved. An agent starts a thread on a cell; not on a page's element, for now.
- **A page's scripts use the scripts' own sheet API**: the cells of its workbook only, reads
  awaited (an `await` of a value is the value, so the same code runs in both), changes only as a
  person acts (0024), and `wb.onChange`. Not files, tabs or pages.

**Why.** An agent writes code well, and a script is fewer round trips and fewer tokens than a
tool call per read and change (goal: easy, fast and cheap for the agent). A file is opened by
its ID or link because names are not unique ("Budget", "Budget (copy)") and a person gives the
agent its link. `list` says what may be edited so that an agent does not plan changes to a file
it may only view. Reads at once and a change sent at the end make a script all or nothing, as
an envelope is (0012). Taking numbers from one file into another is real work, so a script is
not held to one file. A Sheet and a Page have different APIs: a getter of each kind lets the
agent, and TypeScript, know which it has. One `add` per kind gives back the kind made. Moving,
hiding and colouring tabs are how a finished workbook looks finished (lookups and raw data
hidden, the summary first). An agent that learns at once what a change broke fixes it in the
same script; one that finds `#REF!` later spends a call on it. An agent reads a page before it
changes it, and changes code by replacing a piece of it: that is what it does best, and as
cheap as an API of elements, which it would have to learn (and whose selectors miss what a
page's scripts make). One API in a page and in a script is one thing to learn.

**Not chosen.**

- Opening by name: two files may have one name; `list` with a query finds it.
- A file given to `run` itself, as `wb`: a script working in two files could not, and opening
  is one line.
- An `await` on every read, each one a request to the room: slow, and a script would see the
  file change under it.
- One `wb.add({ kind, name })`: what it gives back would be any kind of tab.
- Methods of a page's elements (`query`, `setText`, `setStyle`): see Why.
- A page as three files (HTML, CSS, JavaScript): a script reads a part of one already; CSS a
  workbook's pages share is for when its looks are designed.
- A picture of the page in scripts, for now: `render_page` stays a tool of its own.
- Deleting, sharing and access in scripts: seldom an agent's, hard to take back, and done in the
  app.

**What it means.** The tab methods are the engine's operations (`AddSheet`, `AddTab`,
`RenameSheet`, `DuplicateSheet`, `RemoveSheet`, `MoveSheet`, `HideSheet`, `ShowSheet`,
`SetSheetColor`; `copyTo` is `PasteSheet` of a snapshot); its rules hold (a workbook keeps one
visible tab; a duplicate is placed after its source, then renamed or moved as asked, in one
change). The engine runs where scripts run, with a file's whole state loaded and its
changes kept as one envelope. Where that is (a sandbox of its own, with no network and only
`workbooks`) is the plan's next point.
