# Documents: View, Review, printing

Document view and review controls follow the Word ribbon references in `spec/reference/word/`.

## The ribbon

### DOCS-VIEW-001: The tabs

File, Home, Insert, Layout, References, Review, View and Help appear in order. The command tabs use the single-row ribbon in DOCS-TAB-002.

## View

### DOCS-VIEW-002: Zoom

View's Zoom group offers 50%, 75%, 90%, 100%, 120%, 150%, 175%, 200%, Fit, and the
current percentage when it differs. Entering a percentage sets it. 100% restores actual size.
One Page fits the height and width, Multiple Pages fits two stacked pages, and Page Width and
the status bar's Fit fit the viewport width, leaving a margin of the canvas at each side as Word
does. Ctrl+scroll steps document zoom while over the pages.

### DOCS-VIEW-003: Ruler

"Ruler" (pressed while shown, off as a document opens) shows Word's ruler above the pages: inches
from the page's left edge, its margins shaded, and the caret's paragraph's left indent, first line
indent and right indent as markers. Dragging a marker sets that indent of the selected paragraphs
(`setParagraph`), an eighth of an inch at a time, as one change.

### DOCS-VIEW-004: Navigation

"Navigation" (pressed while open) opens the Navigation pane (DOCS-FIND-001) at "Headings": the
document's headings, indented by their level, the caret's one marked; clicking one puts the caret
at its start and scrolls to it. The pane's "Results" is its search. The list changes as the
document does.

### DOCS-VIEW-005: Immersive Reader

“Immersive Reader” shows the document in a full-window reader. Text Size, Increase Spacing,
Font (Calibri, Sitka, Comic Sans) and Themes change only the reader. Line Focus shows one, three
or five lines with the rest shaded, moved with the arrow keys. Read Aloud offers Play and Pause,
reading speed and installed local browser voices. Exit Immersive Reader and Escape stop speech
and return to the document at the same selection.

### DOCS-VIEW-006: Separate Pages

Separate Pages switches between individual sheets and a continuous surface with no gaps between
sheets. Physical pages retain their contents and print breaks. The page count is hidden in the
continuous view.

## Review

### DOCS-REVIEW-001: Word Count

Review's Proofing group has "Word Count", which opens a dialog "Word Count": Pages, Words,
Characters (no spaces), Characters (with spaces) and Paragraphs, of the selection when text is
selected, else of the document; and "OK". Words as DOCS-TAB-003 counts them; a paragraph is one with
text.

### DOCS-REVIEW-002: Local changes

Show Changes lists recent local edits as cards, newest first: one card for each place edited at
a time, with who made the edits and when, what they did (Added text, Deleted text, Formatted
text…), and the paragraph's words as they are now. Undo and redo are part of the card of the
place they changed, not changes of their own. Choosing a card puts the caret at the start of its
paragraph; a card whose paragraph is gone says so. The list survives closing and reopening the
file.

## Printing

### DOCS-PRINT-001: Print

File's “Print” and Cmd/Ctrl+P open an in-app Print Preview of the document. Each page uses its
paper size and margins and hides editor chrome, carets, selections and review marks. “Print” in
the preview opens the browser print dialog. “Close” and Escape return to editing.

### DOCS-PRINT-002: A PDF

File › Export › “Download as PDF (.pdf)” opens the same preview and explains that the browser’s
print destination “Save as PDF” writes the file. The browser receives the file name as the
suggested PDF title. “Download as Word Document (.docx)” still downloads a Word copy.

## Help

### DOCS-HELP-001: Keyboard Shortcuts

Help's "Keyboard Shortcuts" (and Ctrl/⌘+/) opens a dialog as Word's: the shortcuts' groups listed
at the left, the first chosen; at the right a "Search Shortcuts" box and the chosen group's
shortcuts, each its name and its keys in key caps (⌘, ⌥ and ⌃ on a Mac), other keys after "or".
Typing in the box lists the matches from every group, by name, group or key. The ✕ (and Escape)
closes it. Word's Help, Contact Support and Feedback, which reach Microsoft online, are left out.

### DOCS-HELP-002: What's New

Help's "What's New" opens a pane, as Word's, listing what has changed in the editor, newest
first: each change a card with its title, when, and what people will notice.
