# Pages: editing as shown

Step 2 of pages (`docs/decisions/0022-editing-pages-as-shown.md`): a person changes a page by
clicking what it shows, and their changes and agents' merge. `spec/pages/pages.md` is step 1.

### PAGES-EDIT-001: Every element has an ID

A page's HTML, however it is set (its code applied, an agent's `setHtml` or `editHtml`, a file opened), gives
every element of its body without one an ID: a `data-uid` attribute, `u1`, `u2`, … after the
highest already there; an element whose ID another element before it has gets a new one. The
document's head, scripts, styles, templates and what is inside an `<svg>` get none. An ID given is
kept.

### PAGES-EDIT-002: Edit mode

Home's "Edit Page" (pressed while on) turns Edit mode on and off. While it is on, the page does not
act on clicks: a click selects the element with an ID it is in, outlined; the pointer over an
element outlines it, dashed; Escape leaves nothing selected. Double-clicking an element that holds
no elements edits its text in place: Enter, or clicking elsewhere, keeps the text, as one change;
Escape puts it back. Delete (or Backspace) takes the selected element out, as one change. Off, the
page acts on clicks again, and nothing is selected.

### PAGES-EDIT-003: Changing an element

Home's controls change the selected element, each as one change undone as one: its font, size,
bold, italic, underline, text and fill colour, alignment, padding and corners. Insert adds a
heading, text, a button, an image, a section, a divider, or a value or table from a sheet, after
the selected element (or at the end of the page), and selects it. Design changes the page's own
background, text colour, font and width.

### PAGES-EDIT-004: Shown at once, the page as it was

A change to elements' attributes or text (Edit mode's, or one of an agent's, or another person's)
is shown in the running page without starting it again: what its scripts did stays. Any other
change to its HTML starts it again.

### PAGES-EDIT-005: Undo

Undoing an edit puts back what it changed, and only that: after someone else changed the page, or
an agent wrote it again keeping the element, the element is as it was before the edit, and the
rest of the page is as they left it.

### PAGES-EDIT-006: Edits merge

Two people (or a person and an agent) editing a page at once: edits to different elements both
stay; an edit to an element the other took out is dropped; a page written whole at the same time
as an edit keeps the edit where the element still is.

### PAGES-EDIT-007: Who has what selected

With the file on a server, the element each other person has selected in Edit mode is outlined in
their colour, with their name, on the page as everyone sees it.
