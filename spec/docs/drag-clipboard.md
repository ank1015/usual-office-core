# Document mouse editing and clipboard

### DOCS-DRAG-001: Move or copy a selection

Dragging from highlighted text shows an insertion caret. Releasing moves the selection there in one edit. Option on Mac or Ctrl on Windows copies it. Dropping on the source leaves it intact. This works within the body, header, footer and notes. Moving all the text of a paragraph
removes the emptied paragraph when its container still has another paragraph. A cell,
header, footer or note always keeps a place to write.

### DOCS-DRAG-002: Move or copy objects

Drag a picture by its body or a table by its corner selection handle. The drop caret marks where the object will move or, with the copy modifier, where its copy will go. Resizing and selecting by click remain available. Text ranges can include a picture at their endpoint. The picture has a move cursor and a visible insertion caret beside it.

### DOCS-DRAG-003: External drops

Dropping text, a plain-text file or a supported picture file inserts its contents at the indicated position. Undo removes the insertion in one step.

### DOCS-DRAG-004: Mouse selection units

Double-click selects a word, dragging from the second click extends by words, and triple-click selects the paragraph. Cmd-click on Mac or Ctrl-click on Windows selects the sentence. In the left selection margin, double-click selects the paragraph, triple-click selects the document and dragging extends the selection by displayed lines. A drag at the viewport edge continues scrolling and selecting.

### DOCS-DRAG-005: Tables on the clipboard

Tabular clipboard data pasted into body text retain their rows and columns. Cutting a passage into another document preserves its editable tables. The table's cell menu can delete it and Undo restores its contents.

### DOCS-DRAG-006: Rich and plain clipboard representations

Pasting Word or Google Docs HTML retains headings, lists, emphasis, supported font sizes, colors and hyperlinks. Text and embedded pictures retain their order. When captions and a picture arrive separately, both are inserted together. Cmd/Ctrl+Shift+V inserts only text when it is not applying copied formatting (DOCS-FONT-003). Paste Special (Cmd/Ctrl+Alt+V) offers formatted and text-only paste.

### DOCS-DRAG-007: Undo and redo selections

Undo restores the caret or directed selection from before the edit. Redo restores the selection after it. Typing groups by word, and each paste, cut, replacement and drop is a single step.

### DOCS-DRAG-008: Text context menu

Right-clicking a text selection preserves it and offers Cut, Copy and Paste, plus bold, italic and underline. The picture and table menus remain available on their objects.

### DOCS-DRAG-009: Paste options

The Paste menu offers Keep Source Formatting, Merge Formatting, and Keep Text Only. Merge
Formatting uses the destination's paragraph style and font while keeping source emphasis,
links, lists, tables and pictures. Keep Text Only inserts plain text in the typing format at the
destination. A Paste Options button appears at the end of the paste. Choosing another mode there
changes the last paste in place. One Undo restores the original content and selection.
