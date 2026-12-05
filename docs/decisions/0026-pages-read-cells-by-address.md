# 0026: Pages and components read cells by their address: no bindings, no `data-bind`

This replaces the bindings of 0021 and 0024 (a page's named ranges, `setPageBinding`, the Data
pane's list of them), `data-bind`, and the bindings of sheet components.

**Decided.**

- **A page's scripts read and change cells by their address** (`Sheet1!A1:C9`), with
  `window.usual`'s `getRange`, `getCell`, `setCell`, `setCells`, `clearRange` and `onChange`, as
  now. They are replaced in turn by the scripts' own sheet API (0025), the same in a page as in
  an agent's script.
- **No bindings.** A page is its HTML: no named ranges kept with it, no `setPageBinding`, no
  `getBinding`, no `usual.meta`. A sheet component is the same: it reads by address.
- **No `data-bind`.** An element shows a cell, or an input changes one, by the page's own
  script.
- **The Data pane lists what the running page read and changed** (PAGES-DATA-007), and nothing
  else.
- **Bindings in files and stored changes are dropped as they are read**: a file or a change of
  an earlier version still opens, its bindings left out, and a stored `setPageBinding` changes
  nothing.

**Why.** Bindings and `data-bind` were a second way to reach cells, with a name to learn, a
pane to keep them, and their own rules (what follows inserted rows, what a binding of a page
that has none shows). An agent, and a person, writing a page reads the cells it needs by their
address, as a formula does. Two ways to do one thing is what an agent gets wrong. If addresses
go stale where bindings would not, it is seen in use, and decided then.

**Not chosen.**

- Keeping bindings for people while agents use addresses: the app would keep a feature nobody
  is taught.
- Tables read by name instead (`getTable`): kept for when the sheet API is designed (0025).

**What it means.** Removed from the engine (`Page.bindings`, `SetPageBinding`, a component's
bindings), the app (the Data pane's bindings and bound elements, `data-bind`, `getBinding`,
`meta`), the MCP's page tools, the specs (PAGES-TAB-006, PAGES-DATA-003, 005, 006), and their
tests. Files of every version still open (`crates/core/AGENTS.md`).
