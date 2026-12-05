# 0024: Pages change cells, show their data, take comments, and are seen by agents

Step 3 of pages (decisions 0021, 0022). Pages read the sheets; now they change them, the way they
read and write is shown, people comment on what a page shows, and an agent sees the page it built.

**Decided.** (`render_page` is replaced by 0028: a preview link the agent opens.) (Bindings, `setPageBinding`, `data-bind` and the Data pane's list of them are
replaced by 0026: a page reads cells by their address.)

- **A page changes cells only when a person acts on it.** `usual.setCell`, `usual.setCells` and
  `usual.clearRange` change cells of a sheet (an address names it: a page has no cells), and an
  `<input>`, `<select>` or `<textarea>` bound to one cell (`data-bind`) shows the cell's input and
  changes it when it is changed. The app makes a page's change only while the person viewing it has
  just clicked or typed in it (the browser's user activation, which a frame's click gives the app
  too): a page that writes as it opens, or on a timer, is refused, so opening a page never changes
  the file. Each is one change, the person's, undone as one; refused in Edit mode, to those who may
  only view, and past a rate.
- **Bindings are changed one at a time**, by `setPageBinding {sheet, name, source}` (no source
  takes it out), so that the Data pane changes one binding without writing the page again. Renaming
  one is taking it out and adding it, and changing the elements bound to it, as one change.
- **Data**, a ribbon tab of pages, opens the Data pane: the page's bindings (each one's range, and
  how many elements show it), its bound elements and what each shows, the ones that show nothing
  (a binding no page has, an address that names nothing), and the ranges its scripts read and
  changed as it ran.
- **A comment may be on an element of a page**: `addComment` takes `element` (its `data-uid`) on a
  page, at row 0, column 0; replies, edits, resolving and deleting are as on cells. A thread stays
  when its element is taken out, and says so. Kept in the file (version 19, only when a page has
  one).
- **`render_page` shows an agent the page**: a picture of it as a person sees it, at a width it
  asks for, and what went wrong in its scripts. The server opens the app in a browser of its own
  (Cloudflare's Browser Rendering), at an address that shows that page alone, with a key good for
  one minute and for that file only, read only.

**Why.** A page that cannot change its sheets is a report; with forms and buttons it is an app on
the workbook's data, and the data stays in sheets (decision 0021), where formulas and agents reach
it. Writing only on a person's action keeps a page from changing the file by being opened, and
credits each change to someone. An agent writing HTML it cannot see guesses; with a picture and
the page's errors it fixes what it built.

**Not chosen.**

- A page's own storage: what a page keeps goes in a sheet, which can be hidden.
- Writes from a page's own timers or as it opens, even asked for: every viewer would change the file.
- Rendering in the server without a browser (HTML to an image): a page's scripts, WebGL and fonts
  would not run, and the picture would not be what people see.
- Rendering in a person's open copy of the file: there may be none.
