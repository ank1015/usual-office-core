# Documents: comments and suggestions

Review uses document operations and persists with the document.

## The engine

### DOCS-COMMENT-001: A comment on text

`addComment` with `{ from: { paragraph, at }, to: { paragraph, at } }` starts a thread on that text. Replies, resolve and delete operate on the thread. `document.comments()` returns the threads and their endpoints.
Places move with edits as a caret does: text typed inside a comment's text is in
it, at its ends is not. A comment whose text is all taken out keeps a place where it was, and
`deleted: true`.

### DOCS-SUGGEST-001: Suggestions

The marks `inserted` and `deleted`, each `{ id, author, time }` (who, and the change's time),
mark a suggestion. Text marked `deleted` is still in the document. A paragraph's settings
`inserted` (it was started while suggesting) and `joined` (its end was taken out while suggesting)
mark the paragraph's own break.

### DOCS-SUGGEST-002: Accepting and rejecting

`acceptSuggestions { ids }` and `rejectSuggestions { ids }` (the IDs of the marks;
all of them with `ids` left out): accepting an insertion takes its mark off and a deletion its
text out (and a `joined` break, its paragraphs joined; an `inserted` one, its mark off);
rejecting does the opposite. Each is one change; undo puts back the marks. Merged as text edits
are.

### DOCS-SUGGEST-003: In the file and in .docx

Comments and suggestions are kept in the file, and written to and read from .docx as Word's
comments and tracked changes (DOCS-FILE-021 to 024). Opening the Word file keeps the threads
and leaves each supported suggestion available to accept or reject.

### DOCS-SUGGEST-007: Making an edit as a suggestion

`document.suggestEdits(ops, { id, author, time })` gives the operations for making a
document edit as a suggestion, without changing the document. Offsets in each input operation
are those after the preceding ordinary edits. Typing keeps its formatting and marks an insertion.
Deleting keeps the text marked as a deletion, except that deleting the same author's suggested
insertion takes that text out. Splitting marks the start of the new paragraph as inserted.
Joining marks the first paragraph's end as joined. A deletion across paragraphs suggests the
text and every break it would take out. A removal that names a paragraph more than once takes it
out once, as the ordinary removal does. Formatting is tracked as in DOCS-SUGGEST-008.

## The app

### DOCS-COMMENT-002: Comments

Review's Comments group: "New Comment" (and Ctrl/⌘+Alt+M) starts a comment on the selection (or
the word at the caret), its card at the page's right, beside its text; "Previous", "Next",
"Delete" and "Show Comments" (the comments pane). A comment's text is shaded in
its author's colour while the comment is open, light yellow else. Insert's "New Comment" does the
same.

### DOCS-SUGGEST-004: Editing, Suggesting and Viewing

The ribbon's right has "Editing" with a menu of "Editing", "Reviewing" and "Viewing", as Word's
(see DOCS-SUGGEST-010 for tracking options). In Suggesting, typing is an insertion and deleting
a deletion (DOCS-SUGGEST-001): insertions underlined and deletions struck through, in their
author's colour, with a bar in the margin by their lines. In Viewing nothing can be changed.

### DOCS-SUGGEST-005: Reviewing

Review's Tracking group: "Accept" (and its menu: Accept This Change, Accept All Changes),
"Reject" (Reject This Change, Reject All Changes), "Previous" and "Next" (go to a suggestion and
select it); "Markup view": "All Markup", "Simple Markup" (the text as if accepted, a bar in the
margin) and "No Markup". Each suggestion has a card at the page's right: who, when, what
("Inserted: …", "Deleted: …"), with Accept and Reject.

### DOCS-SUGGEST-008: Reviewing formatting

A formatting revision records the previous and proposed value of each affected run or paragraph property. The margin describes the change, for example “Formatted: Bold”. Accept keeps the proposed formatting. Reject restores each affected run's or paragraph's prior formatting, including its style, numbering restart or set value, paragraph mark, direction, tab stops, borders and shading. A section-break decision includes the section settings on both sides of the break.

### DOCS-SUGGEST-009: Reviewing tables

In Reviewing mode insert and delete table, row and column commands, merge and split work in the document. The margin identifies pending table structure beside the affected cells, including nested tables and edits to a selected row or column. Separate insertions or deletions on the same axis of an unmerged table can be decided independently. Overlapping edits, or a change of axis, share the decision for the grid. Accept keeps the resulting grid. Reject restores the original grid and retains edits in surviving cells.

### DOCS-SUGGEST-010: Consecutive edits and review commands

Consecutive typing or deletion by one author at the same editing position shares a suggestion, including spaces. Replacing a double-clicked word only deletes the selected word. Editing, Reviewing and Viewing are the available modes. Ctrl/Cmd+Shift+E toggles tracking. Track Changes offers Off and Just Mine. Accept and Reject each support the current change, moving to the next change, all changes shown, all changes, or all changes and stopping tracking. Original shows the earlier content. Show Markup controls insertions and deletions, formatting and comments. Inactive margin cards collapse beside their anchor.

### DOCS-COMMENT-003: Local comment threads

File > Options stores Your name locally, initially You. Comments and revisions show the full display name, initials and local date and time. Resolving a thread collapses it and keeps Reopen available. The Comments pane filters All, Active or Resolved. Delete offers the current thread, all threads or all resolved threads. Posting a reply retains focus in the reply box. Cutting an entire commented passage and pasting it elsewhere in the document moves the thread to its text, with cut and paste independently undoable. Mentions have no account directory in the local editor.

### DOCS-ACCESS-001: Check Accessibility

Review › Check Accessibility and the accessibility status button open a pane listing errors and
warnings. Each result selects its location and offers recommended actions. Check pictures and
shapes for missing alt text, tables for missing header rows and merged cells, headings for skipped
levels and empty text, link labels for unclear text, and visible text for insufficient contrast.
For an unclear link to a named bookmark, the checker shows the destination and offers its name as replacement text.
A decorative drawing needs no description. The status reads “Accessibility: Good to go” when the
list is empty and “Accessibility: Investigate” otherwise. Fixes update the document and support Undo.
