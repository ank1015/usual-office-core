# 0021: HTML pages: a tab of HTML, reading the sheets

**Decided.** (Bindings and `data-bind` are replaced by 0026: a page reads cells by their
address.) The second kind of tab (decision 0020) is a page (`html`; "HTML artifact" in the
app): a web page of the workbook's own, HTML with its `<style>` and `<script>`s, shown across
the whole editor in place of the grid. It comes in three steps, each one live before the next:

1. **A page exists, runs and reads.** `addTab` adds one; `setPage` sets its HTML and its bindings,
   all of it, as one change. It runs in a sandboxed frame (`allow-scripts`, no same origin), with
   the components' policy: no network. It reads the sheets: `data-bind` on an element, and
   `window.usual` in scripts, the same bridge components have. Its ribbon is Code (its HTML
   beside it, as text), View (desktop, tablet and phone widths) and Review. Agents write it with
   `write_page` and read it with `read_page`.
2. **Editing it as it is shown.** Click an element, change its text, font, size, colour,
   spacing. The page is then kept as a tree of elements, each with an ID (decision 0003), so that
   people's and agents' edits to it merge as cells' do; an agent writing the whole page keeps
   the IDs of what it did not change.
3. **Both ways.** A page changes cells, credited to the person using it, only when they click or
   type in it; its Data tab; agents see what they made (a render tool).

- **Sheets hold the data; pages show it.** A page has no cells of its own, and keeps nothing a
  sheet could. What it needs to keep, it keeps in a sheet. What a page offers to the others is
  itself: its text and how it looks, for a document or a slide to show later.
- **A binding is a name for a range of a sheet, by the sheet's ID** (`ComponentBinding`, as a
  component has): it follows its cells when rows and columns are inserted or deleted, and when
  the sheet is renamed. A page also reads addresses (`data-bind="Sheet1!B2"`, `getRange`), as
  they are when it reads them, so that a person writing HTML needs no binding first.
- **A page is written whole.** `setPage` replaces its HTML: two changes to it at once, the later
  wins. People edit its code as text and apply it; the code pane says when the page changed
  since they began. Step 2 is when two edits to one page both stay.
- **The file holds a page at version 17** (`kind` and `page` on its tab); a workbook without a
  page is written as before. A page's tab has an empty grid, which the file still writes.

**Why.** Agents build pages well: with code, as no fixed set of controls allows. Kept in the
workbook beside the sheets they show, a page is live (the numbers change, the page with them),
shared, credited and undone as everything else is, and the same for every agent. Sheets as the
only data keeps one model of data, which formulas, history, merging and agents already know.
Steps that each go live let what people do with the first say what the next needs.

**Not chosen.**

- A page that keeps data of its own (a key-value store, a form's answers): a second model of
  data, which nothing else (formulas, find, agents' tools) would read.
- The page as a tree of elements now: an HTML parser in the engine, and merging of elements,
  before anyone edits a page as it is shown. Its HTML as text now changes to a tree in step 2,
  with its own file version; `setPage` stays, as the whole page given to the tree.
- Libraries loaded from a CDN: a page would then reach the network. Those agents use most are to
  be served with the app instead, as components declare theirs (`libs`).
- A page writing cells now: a page writing as it loads would make a change for every person who
  opens it. Writing waits for step 3, and a click or a key in the page.
