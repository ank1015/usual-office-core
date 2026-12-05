# Documents: comments and suggestions

Phase 4 of `docs/plans/docs.md`, decision 0031. Word for the web is the reference
(`spec/reference/word/06-review-ribbon.png`).

Stored data: file format

## The engine

### DOCS-COMMENT-001: A comment on text

`addComment` with `{ sheet, from: { paragraph, at }, to: { paragraph, at } }` (a document's tab)
starts a thread on that text, as on a cell; replies, resolving and deleting a thread are as a
cell's. `Workbook.comments(sheetId)` gives a document's threads with their `from` and `to`.
Places move with edits as a caret does (DOCS-MODEL-007): text typed inside a comment's text is in
it, at its ends is not. A comment whose text is all taken out keeps a place where it was, and
`deleted: true`.

### DOCS-SUGGEST-001: Suggestions

The marks `inserted` and `deleted`, each `{ id, author, time }` (who, and the change's time),
mark a suggestion. Text marked `deleted` is still in the document. A paragraph's settings
`inserted` (it was started while suggesting) and `joined` (its end was taken out while suggesting)
mark the paragraph's own break.

### DOCS-SUGGEST-002: Accepting and rejecting

`acceptSuggestions { sheet, ids }` and `rejectSuggestions { sheet, ids }` (the IDs of the marks;
all of them with `ids` left out): accepting an insertion takes its mark off and a deletion its
text out (and a `joined` break, its paragraphs joined; an `inserted` one, its mark off);
rejecting does the opposite. Each is one change; undo puts back the marks. Merged as text edits
are.

### DOCS-SUGGEST-003: In the file and in .docx

Comments and suggestions are kept in the file, and written to and read from .docx as Word's
comments and tracked changes (DOCS-FILE-021 to 024). Opening the Word file keeps the threads
and leaves each supported suggestion available to accept or reject.

### DOCS-SUGGEST-007: Making an edit as a suggestion

`Workbook.suggestEdits(sheet, ops, { id, author, time })` gives the operations for making a
document edit as a suggestion, without changing the workbook. Offsets in each input operation
are those after the preceding ordinary edits. Typing keeps its formatting and marks an insertion.
Deleting keeps the text marked as a deletion, except that deleting the same author's suggested
insertion takes that text out. Splitting marks the start of the new paragraph as inserted.
Joining marks the first paragraph's end as joined. A deletion across paragraphs suggests the
text and every break it would take out. Formatting is applied as given.

## The app

### DOCS-COMMENT-002: Comments

Review's Comments group: "New Comment" (and Ctrl/⌘+Alt+M) starts a comment on the selection (or
the word at the caret), its card at the page's right, beside its text; "Previous", "Next",
"Delete" and "Show Comments" (the comments pane, as a sheet's). A comment's text is shaded in
its author's colour while the comment is open, light yellow else. Insert's "New Comment" does the
same.

### DOCS-SUGGEST-004: Editing, Suggesting and Viewing

The ribbon's right has "Editing" with a menu of "Editing", "Suggesting" and "Viewing", as Word's
(Review's "Track Changes" is the same choice). In Suggesting, typing is an insertion and deleting
a deletion (DOCS-SUGGEST-001): insertions underlined and deletions struck through, in their
author's colour, with a bar in the margin by their lines. In Viewing nothing can be changed.

### DOCS-SUGGEST-005: Reviewing

Review's Tracking group: "Accept" (and its menu: Accept This Change, Accept All Changes),
"Reject" (Reject This Change, Reject All Changes), "Previous" and "Next" (go to a suggestion and
select it); "Markup view": "All Markup", "Simple Markup" (the text as if accepted, a bar in the
margin) and "No Markup". Each suggestion has a card at the page's right: who, when, what
("Inserted: …", "Deleted: …"), with Accept and Reject.

### DOCS-SUGGEST-006: Agents suggest

In a script, `doc.suggesting = true` makes the script's edits to that document suggestions by the
agent (`help('docs')` says when).
