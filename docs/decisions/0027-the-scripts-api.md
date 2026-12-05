# 0027: The scripts' API: sheets and ranges as Office.js names them, one SDK for scripts and pages, run in QuickJS

The rest of what 0025 began. The whole API is `packages/sdk/api.d.ts`: that file is what agents
are taught (`help()`), what the SDK is checked against, and what this decision describes.

(`render_page` is replaced by 0028: an agent sees a page by a preview link.)

**Decided.**

- **The words of Office.js, without its ceremony.** Ranges by address (`sheet.range("A1:D20")`,
  `usedRange`, `workbook.range("Data!A1")`), `values`, `formulas`, `text`, `address`, `cell`,
  `row`, `column`, `offset`, `resize`, `insertRows`, `tables`, `charts`, `freeze`: names models
  already know. Short ones (`range`, not `getRange`), and no `load()` or `context.sync()`.
- **Reads are properties; changes are methods** (`setValues`, `setFormat`, `setNumberFormat`,
  `setStyle`, `setBorders`, …). `range.values = …`, `range.formulas = …`, `range.numberFormat =
…` and `range.style = …` do what the methods do, since that is what a model that knows
  Office.js writes.
- **A write is typing.** `setValues` takes values as a person types them: `"=B2*1.05"` is a
  formula, `"5%"` a percentage, `"'=x"` text. A grid on one cell fills from it, as large as it
  is; one value fills the range, and one formula is filled as Excel fills it down and across.
- **`describe()` is where an agent starts**: a workbook's tabs, and each sheet's used range,
  blocks of data with their headers and first rows, tables, charts, merged cells and the
  formulas showing errors. One call tells an agent what it would otherwise read cell by cell.
- **Tables read as rows by header** (`table.rows` → `[{ Region: "EU", Sales: 1200 }]`), and grow
  by `addRows`: what a summary, and a page's form, work with.
- **Looks are part of the API**: formats, number formats, the workbook's cell styles, borders,
  column widths and fitting them, merging, tables and their styles, charts from a block of data,
  conditional formats, validation and checkboxes, notes and links. A finished workbook is made
  of these; an agent that has to look each one up in the engine's operations makes plain ones.
- **The engine's operations stay reachable**, by `workbook.ops([...])`, for what has no method
  (pivots, slicers, outlines, print setup); `help("ops")` lists them. A method is added when
  agents keep reaching for one.
- **What a script broke is said.** Deleting tabs, rows, columns and names gives back the
  formulas that now show an error; and `run` gives back, for each workbook, the formulas showing
  an error that did not before the script.
- **Agents learn by asking.** `run`'s description is a short guide and the core of the API;
  `help()` lists the topics, `help("Range")` gives one interface, `help("Range.setFormat")` one
  member and the types it uses, `help("design")` and `help("pages")` the guides to a workbook
  and a page that look finished, `help("functions")` the functions formulas have,
  `help("op:addChart")` one operation's fields. An unknown method throws saying what there is
  ("Range has no getValues: values is a property").
- **One SDK, `packages/sdk`**: its objects are handles (a workbook, a sheet, an address), and
  every read and change is one call to its host, which runs the engine. A script's host is the
  Worker's engine, called at once; a page's is the app's, called over the page's port, so each
  read gives a promise. The page has a part of the API (`PageWorkbook`): cells and tables, and
  changes only as a person acts (0024). `window.usual` stays, for pages written before.
- **Scripts run in QuickJS** (compiled to wasm) in the Worker, the engine beside it: no
  network, no clock but the script's start, a time and memory limit, and only `workbooks`,
  `help` and `console`. `run` gives back what the script returns (as JSON, cut short past a
  size), what it logged, each workbook's change (made, with its version, or refused, and why)
  and the errors it left; a thrown error with the script's line.
- **`run` and `render_page` are the MCP's tools.** The fourteen of 0014 go: each is a line of a
  script.

**Why.** Goals of 0025: easy, finished-looking, fast and cheap. Names a model knows cost nothing
to teach; one way to read and two spellings of a write it might guess are safer than a lookup.
Typing semantics mean a script writes data and formulas in one call, as a person would. A
summary first, and tables as rows, answer an agent's first questions in one call each. One SDK
behind two hosts means a page and a script cannot drift apart. QuickJS keeps the engine and the
file's state in the Worker, where reads are at once; a Worker of its own per script (Cloudflare's
Worker Loader) would load the 9 MB engine each time, and its calls back would all be awaited.

**Not chosen.**

- Office.js as it is (`getRange`, `load`, `sync`): its ceremony is for a far document; ours is
  here.
- Google Apps Script's `getValues`/`setValues` pairs throughout: one spelling of a read.
- An API of only the engine's operations, as `apply_operations` was: correct, and plain
  workbooks.
- Keeping the fourteen tools beside `run`: two ways to do each thing.
- A tool of its own for help: one more tool to describe; it is a line of a script.
- Gridlines in the API: they are a viewer's, not the file's.

**What it means.** A new package, `packages/sdk` (the declarations, guides, handles and host);
the server's `run` tool, its sandbox and limits; the app's page bridge serving the same SDK;
`spec/agents/` for what agents see; the MCP's old tools and their tests removed.
