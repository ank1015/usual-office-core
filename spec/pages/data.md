# Pages: changing cells, data, comments, and the picture agents see

Step 3 of pages (`docs/decisions/0024-pages-change-cells-take-comments-and-are-seen.md`).
`spec/pages/pages.md` is step 1, `spec/pages/editing.md` step 2.

## Changing cells

### PAGES-DATA-001: A page changes cells

In a page's scripts, `range.setValues(values)` (a grid, or one value for every cell),
`range.clear()` (the contents) and `table.addRows(rows)` (decision 0027) change cells of a sheet,
as if typed there, and give a promise that is kept once the change is made, or refused saying
why; at most 500 cells typed a change (a clear is one, however large). `window.usual`'s `setCell`, `setCells` and `clearRange` do the
same for pages written before. An address must name a sheet (a page has no
cells); one naming a page or nothing is refused, saying why, and nothing changes.

### PAGES-DATA-002: Only when a person acts

A page's change is made only while the person viewing the page has just clicked, pressed a key or
typed in it. One made as the page opens, on a timer, or later than a few seconds after the person
acted is refused ("A page changes cells only when someone clicks or types in it"), and nothing
changes: opening a page never changes the file. Changes are also refused in Edit mode, to those who
may only view the file ("You can only view this file"; `workbook`'s: "You may only view …"), and past 20 a second.

### PAGES-DATA-003: Removed

Inputs bound to a cell with `data-bind`: removed by decision 0026. A page's script sets a cell
when its input changes.

### PAGES-DATA-004: Each change is the person's

Each change a page makes is one change: in the file's history as the person's, undone (and redone)
as one, and shown to others at once, as one typed in the sheet is.

## The Data tab

### PAGES-DATA-005: Removed

A page's bindings, in the Data pane: removed by decision 0026.

### PAGES-DATA-006: Removed

A page's elements with `data-bind`, in the Data pane: removed by decision 0026.

### PAGES-DATA-007: What the page read and changed

A page's ribbon has a Data tab; its "Data Pane" opens the Data pane beside the page. It lists the
ranges the running page's scripts read and the cells
it changed, most recent first, since it started.

## Comments

### PAGES-REVIEW-001: Commenting on an element

With an element selected in Edit mode, Review's "New Comment" (and the element's own "Comment"
in its selection label) starts a thread on it. Replying, editing, resolving and deleting are as on
a cell's comments, each one change.

### PAGES-REVIEW-002: Seeing comments

An element with an open thread shows a comment mark at its top right, in Edit mode and out of it;
clicking it opens the thread. Review's "Show Comments" lists the page's threads, each with the
element it is on; one whose element was taken out stays, saying so, until it is resolved or deleted.

### PAGES-REVIEW-003: Agents and comments

In a script, `page.comments` gives the page's comment threads: each one's ID, where it is (its
element's start tag and text), whether it is resolved, and its messages (author, text, time). An
agent replies to and resolves them (`thread.reply`, `thread.resolve`), credited to it
(`spec/agents/scripts.md`).

## The picture agents see

### PAGES-RENDER-001: Removed

`render_page`, a picture of a page: removed by decision 0028; an agent opens a preview link
(AGENTS-PAGES-002).

### PAGES-RENDER-002: Removed

What `render_page` showed: removed by decision 0028, with it.
