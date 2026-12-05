# Documents: the caret and keyboard

### DOCS-KEY-001: Clicking in a page margin

A single click in the top or bottom margin puts the caret in the body text on that page.
Above the first line and below the last line, it goes to the nearest end of the text.
Clicking in the left margin alongside a line selects that visual line, including when
a paragraph wraps. Clicking in the right margin goes to that line's end. Shift+click
extends to the clicked line edge. Double-clicking a header or footer still opens it
and Escape returns to the body selection from before the double-click.

### DOCS-KEY-002: Clicking the grey canvas

Clicking in the grey area around a page or between two pages preserves the current
selection and gives the document the keyboard. The next key edits at the preserved
position, including when the click is between two fragments of a paragraph. Page and
canvas clicks work at every zoom.

### DOCS-KEY-003: A line break within a paragraph

Shift+Enter replaces the selection with a manual line break. The caret moves to the
start of the next line within the same paragraph, keeping its style and list marker.
Backspace just after the break or Delete just before it removes the break and rejoins
the lines. Undo reverses the insertion as one step.

### DOCS-KEY-004: Tab while writing

At the start of an ordinary paragraph, Tab increases the paragraph's indent by one
ribbon indent step and Shift+Tab decreases it to a minimum of zero. Inside a line,
Tab inserts four spaces and advances the caret. It replaces an ordinary text
selection with the same spacing. Shift+Tab within a line keeps the caret there.
The list-level shortcuts at the start of a list item and Tab navigation in tables
continue to work.

### DOCS-KEY-005: Moving by paragraph and line

Cmd+Up and Cmd+Down go to the start of the preceding or following paragraph on Mac.
At the start of the document Cmd+Up stops there, and in the last paragraph Cmd+Down
goes to the end. Option+Up goes to the start of the current paragraph or, from its
start, to the start of the preceding paragraph. Option+Down goes to the end of the
current paragraph or, from its end, to the end of the following paragraph.
Ctrl+Up goes to the current or preceding paragraph's start and Ctrl+Down goes to the
next paragraph's start, or the document's end in the last paragraph.
Cmd+Left and Cmd+Right go to the start and end of the visual line. Adding Shift
to any of these chords extends from the original anchor. At the document limits,
repeating the move keeps the caret at the limit.

### DOCS-KEY-006: Moving and deleting by word

Option+Left and Ctrl+Left go to the start of the preceding word or punctuation,
skipping any spaces before the caret. Option+Right goes to the end of the next word
or punctuation. Ctrl+Right also passes any immediately following spaces. A comma
between words is its own stop, even when there is no space. With Shift, the movement
extends from the original anchor. Option and Ctrl with Backspace or Delete remove
the text from the caret to the corresponding word stop within the paragraph.

### DOCS-KEY-007: Moving between columns

Down from the last line of a text column moves to the first line of the next
column in reading order. Up from the first line of a column moves to the last
line of the previous column. The caret keeps its preferred horizontal distance
from the column's left edge, clamped to the destination line. With Shift, the
original selection anchor stays fixed.

### DOCS-KEY-008: Returning to the writing position

After applying a ribbon command, or dismissing its menu or dialog, typing resumes at the saved document selection. Inserting a page
break resumes on the following page. Inserting a symbol resumes after the symbol.

### DOCS-KEY-009: Inserting contents at the writing position

Inserting a table of contents in body text places it at the caret, splitting a paragraph
when text lies on both sides. The next keystroke goes into body text immediately after
the contents. Undo restores the original paragraph.

### DOCS-KEY-010: Ending a line with a note reference

End and Cmd+Right reach the end of their visual line, including after a terminal
footnote or endnote reference. Backspace there removes that reference and its
note, leaving the following paragraph and its style intact. Undo restores the note.
