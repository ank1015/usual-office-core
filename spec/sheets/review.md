# Reviewing sheets

### SHEETS-REVIEW-001: Resolved threads

The Comments pane shows the current sheet's threads in cell order. Filter to all, active, or
resolved threads. A resolved card is marked Resolved and can be reopened with its replies intact.
Resolve and reopen are undoable. Resolved cells keep a grey marker.

### SHEETS-REVIEW-002: Comment bylines

A comment card identifies its cell. Messages carry the author's name from File › Options when
posted. The active card shows the original date and time in the browser's language and time zone.

### SHEETS-REVIEW-003: Comment actions

A thread's menu offers Link to comment, Edit comment, Resolve thread, and Delete thread. A
copied link opens the thread in the same locally stored workbook and selects its current cell.
Deleting a thread is immediate and undoable. The grid menu offers New Comment on an unannotated
cell and comment actions on one with a thread.

### SHEETS-REVIEW-004: Notes

New notes start with the local author's name on the first line. A note box can be moved and
resized while editing. Its size and offset are kept for the open sheet editor. Show All Notes
has a checked state, and Show/Hide Note can toggle a note independently while it is on.
The cell menu groups actions for an existing note under Notes.

### SHEETS-REVIEW-005: Show Changes

Show Changes lists recent workbook edits as cards with an author, time, and the affected sheet
and cell or range where available. Cell edits show the previous and new values. The pane can
show all changes or filter to a sheet or a range within a sheet. The cell menu opens with the
selected range as the filter.

### SHEETS-REVIEW-006: Review ribbon

Review's single-line ribbon groups direct commands for spelling, workbook statistics, new,
previous, next and delete comment, the Comments pane, and Show Changes. Notes opens its dropdown
from a single button. Review commands remain available in ribbon overflow and command search.

### SHEETS-REVIEW-007: Version History

Review › Changes › Version History opens the local workbook version history available from File.

### SHEETS-REVIEW-008: Comment anchors

A comment and its indicator follow the cell when a row is inserted above it. Undo puts both
back at the original address.

### SHEETS-REVIEW-009: Cell indicators

The cell's top-right corner shows a purple triangle for an active comment and a red triangle
for a note.

### SHEETS-REVIEW-010: Spelling

F7 and Review › Spelling open the Spelling pane. A check visits the active sheet's text cells
in row order, starting at the active cell and wrapping once to the beginning. A selection of
more than one cell limits the check to those cells. Formula results, spill cells and non-text
values are skipped.

The pane shows the current cell's text under Not in Dictionary, marks the word being checked,
and lists Suggestions ranked by edit cost and common word frequency from the shared English (U.S.) dictionary. Ignore skips the occurrence.
Ignore All skips that word for the check. Add to Dictionary saves the word in the local
dictionary shared with documents. Change replaces the occurrence with the selected suggestion.
Change All replaces occurrences of that word in the checked cells. Each Change or Change All is
one undoable workbook edit. The pane reports “All spellings are perfect.” and “Spell Check
complete. You are good to go!” at the end.
